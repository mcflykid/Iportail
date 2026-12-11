"""Profil du pilote de lecture Alpine. Aucune source d’app n’est interprétée ici."""
import ctypes as c
import errno
import os
import platform
import re
import resource
import subprocess
import sys

libc = c.CDLL(None, use_errno=True)
u32, u64 = c.c_uint32, c.c_uint64
NO_NEW_PRIVS, SET_SECCOMP = 38, 22
EXECUTE, READ_FILE = 1, 4


def verifier(resultat):
    if resultat < 0:
        raise OSError(c.get_errno())
    return resultat


class Regles(c.Structure):
    _fields_ = [('fichiers', u64)]


class Chemin(c.Structure):
    _pack_ = 1
    _fields_ = [('droits', u64), ('fd', c.c_int32)]


def confiner_fichiers(node, architecture):
    # Le chargeur de l’image résout les bibliothèques avant toute exécution de l’app.
    musl = '/lib/ld-musl-' + architecture + '.so.1'
    liste = subprocess.check_output([musl, '--list', node], stderr=subprocess.DEVNULL, text=True)
    fichiers = {os.path.realpath(node): EXECUTE | READ_FILE, os.path.realpath(musl): EXECUTE | READ_FILE}
    for chemin in re.findall(r'=>\s+(/[^\s]+)', liste):
        chemin = os.path.realpath(chemin)
        if not chemin.startswith(('/lib/', '/usr/lib/')):
            raise ValueError()
        fichiers.setdefault(chemin, READ_FILE)

    abi = verifier(libc.syscall(444, 0, 0, 1))
    if abi < 3:
        raise ValueError()
    # Tous les droits de fichiers jusqu’à TRUNCATE (ABI 3), puis IOCTL_DEV à partir de l’ABI 5.
    regles = Regles((1 << (16 if abi >= 5 else 15)) - 1)
    profil = verifier(libc.syscall(444, c.byref(regles), c.sizeof(regles), 0))
    try:
        for chemin, droits in fichiers.items():
            fd = os.open(chemin, os.O_PATH | os.O_CLOEXEC)
            try:
                verifier(libc.syscall(445, profil, 1, c.byref(Chemin(droits, fd)), 0))
            finally:
                os.close(fd)
        verifier(libc.syscall(446, profil, 0))
    finally:
        os.close(profil)


class Instruction(c.Structure):
    _fields_ = [('code', c.c_ushort), ('oui', c.c_ubyte), ('non', c.c_ubyte), ('valeur', u32)]


class Programme(c.Structure):
    _fields_ = [('longueur', c.c_ushort), ('instructions', c.POINTER(Instruction))]


# Numéros de l’ABI Linux pour le démarrage de musl, V8 et libuv. Tout autre appel renvoie EPERM.
# Pas de création de socket, signal interprocessus, débogage, io_uring ni création de processus.
# Les descripteurs initiaux sont exclusivement les trois flux fournis par le cœur.
# Les paires suivent l’ordre x86_64, aarch64. Un tiret dans la table du noyau correspond à None.
APPELS = {
    'read': (0, 63), 'write': (1, 64), 'open': (2, None), 'openat': (257, 56),
    'close': (3, 57), 'stat': (4, None), 'fstat': (5, 80), 'lstat': (6, None),
    'newfstatat': (262, 79), 'statx': (332, 291), 'lseek': (8, 62),
    'mmap': (9, 222), 'mprotect': (10, 226), 'munmap': (11, 215), 'brk': (12, 214),
    'mremap': (25, 216), 'madvise': (28, 233), 'pread64': (17, 67),
    'readv': (19, 65), 'writev': (20, 66), 'access': (21, None), 'faccessat': (269, 48),
    'getcwd': (79, 17), 'readlink': (89, None), 'readlinkat': (267, 78),
    'sched_yield': (24, 124), 'nanosleep': (35, 101), 'uname': (63, 160),
    'gettimeofday': (96, 169), 'getrlimit': (97, 163), 'getrusage': (98, 165),
    'sysinfo': (99, 179), 'getpid': (39, 172), 'getppid': (110, 173), 'gettid': (186, 178),
    'getuid': (102, 174), 'getgid': (104, 176), 'geteuid': (107, 175), 'getegid': (108, 177),
    'getgroups': (115, 158), 'getcpu': (309, 168), 'getrandom': (318, 278),
    'sched_getaffinity': (204, 123), 'clock_gettime': (228, 113), 'clock_getres': (229, 114),
    'clock_nanosleep': (230, 115), 'rt_sigaction': (13, 134), 'rt_sigprocmask': (14, 135),
    'rt_sigreturn': (15, 139), 'sigaltstack': (131, 132), 'arch_prctl': (158, None),
    'execve': (59, 221), 'exit': (60, 93), 'exit_group': (231, 94), 'futex': (202, 98),
    'set_tid_address': (218, 96), 'set_robust_list': (273, 99), 'rseq': (334, 293),
    'poll': (7, None), 'select': (23, None), 'pselect6': (270, 72), 'ppoll': (271, 73),
    'pipe': (22, None), 'pipe2': (293, 59), 'recvfrom': (45, 207), 'getsockname': (51, 204),
    'getpeername': (52, 205), 'getsockopt': (55, 209), 'eventfd2': (290, 19),
    'epoll_create': (213, None), 'epoll_create1': (291, 20), 'epoll_wait': (232, None),
    'epoll_ctl': (233, 21), 'epoll_pwait': (281, 22),
}
ABI = {'x86_64': (0, 0xc000003e, 56, 72, 302), 'aarch64': (1, 0xc00000b7, 220, 25, 261)}


def filtre_appels(architecture):
    colonne, arch, clone, fcntl, prlimit = ABI[architecture]
    charger = lambda champ: Instruction(0x20, 0, 0, champ)
    egal = lambda valeur, oui, non: Instruction(0x15, oui, non, valeur)
    retour = lambda valeur: Instruction(0x06, 0, 0, valeur)
    permis, refuse = 0x7fff0000, 0x50000 | errno.EPERM
    filtre = [charger(4), egal(arch, 1, 0), retour(0x80000000), charger(0)]
    # clone3 doit annoncer ENOSYS pour que la libc utilise clone, dont les drapeaux sont filtrables.
    filtre += [egal(435, 0, 1), retour(0x50000 | errno.ENOSYS)]
    def argument(numero, champ, valeurs):
        # Si ce n’est pas cet appel, continuer au test suivant en conservant le numéro dans A.
        filtre.extend([egal(numero, 0, len(valeurs) + 6), charger(champ + 4), egal(0, 1, 0), retour(refuse), charger(champ)])
        for index, valeur in enumerate(valeurs):
            filtre.append(egal(valeur, len(valeurs) - index, 0))
        filtre.extend([retour(refuse), retour(permis)])

    # pthread_create de musl ou glibc, sans variante permettant fork ou un espace de noms.
    argument(clone, 16, [0x7d0f00, 0x3d0f00])
    # F_GETFD, F_SETFD, F_GETFL et F_SETFL servent aux pipes de libuv.
    argument(fcntl, 24, [1, 2, 3, 4])
    # musl consulte les limites via prlimit64. Le PID nul désigne ce processus seul ;
    # la limite dure initiale reste imposée par le noyau.
    argument(prlimit, 16, [0])
    for paire in APPELS.values():
        if paire[colonne] is not None:
            filtre += [egal(paire[colonne], 0, 1), retour(permis)]
    filtre.append(retour(refuse))
    return filtre


def confiner_appels(architecture):
    filtre = filtre_appels(architecture)
    instructions = (Instruction * len(filtre))(*filtre)
    verifier(libc.prctl(SET_SECCOMP, 2, c.byref(Programme(len(filtre), instructions)), 0, 0))


def main():
    node = os.path.realpath(sys.argv[1])
    architecture = platform.machine()
    if architecture not in ABI or os.geteuid() == 0:
        raise ValueError()
    with open(os.path.join(os.path.dirname(__file__), 'pilote-entree.mjs'), encoding='utf-8') as entree:
        programme = entree.read()
    source = sys.stdin.buffer.read(32769)
    if len(source) > 32768:
        raise ValueError()
    id_app = sys.argv[2]
    # Une installation qui ne peut abandonner un groupe supplémentaire écarte le pilote.
    if os.getegid() != os.geteuid():
        raise ValueError()
    if set(os.getgroups()) - {os.getegid()}:
        os.setgroups([])
    verifier(libc.prctl(NO_NEW_PRIVS, 1, 0, 0, 0))
    confiner_fichiers(node, architecture)
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    resource.setrlimit(resource.RLIMIT_CPU, (1, 1))
    resource.setrlimit(resource.RLIMIT_AS, (768 << 20, 768 << 20))
    resource.setrlimit(resource.RLIMIT_NOFILE, (64, 64))
    confiner_appels(architecture)
    os.execve(node, [node, '--permission', '--jitless', '--max-old-space-size=16',
                    '--max-semi-space-size=1', '--input-type=module', '-e', programme, '--', id_app, source.decode()], {})


if __name__ == '__main__':
    try:
        main()
    except Exception:
        sys.exit(1)
