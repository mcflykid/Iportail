import assert from 'node:assert/strict';
import test from 'node:test';
import * as widgets from '../web/public/widgets.js';

const octets = (...n) => Buffer.from(n);
function boite(type, ...contenu) {
  const corps = Buffer.concat(contenu);
  const entete = Buffer.alloc(8);
  entete.writeUInt32BE(entete.length + corps.length);
  entete.write(type, 4);
  return Buffer.concat([entete, corps]);
}
function piste(type, configuration, longueur = 78) {
  return boite('trak', boite('mdia', boite('minf', boite('stbl',
    boite('stsd', octets(0, 0, 0, 0, 0, 0, 0, 1), boite(type, Buffer.alloc(longueur), configuration))))));
}
const aac = boite('esds', octets(0, 0, 0, 0, 3, 22, 0, 1, 0, 4, 17, 0x40,
  0x15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 2, 0x12, 0x10));
const h264 = piste('avc1', boite('avcC', octets(1, 0x64, 0, 0x1f, 0xff, 0xe0, 0)));
const init = Buffer.concat([boite('ftyp'), boite('moov', h264, piste('mp4a', aac, 28), boite('mvex'))]);

test('identifie le profil AVC et le type objet AAC dans les pistes MP4', () => {
  assert.equal(widgets.typeInitialisationCamera?.(init), 'video/mp4; codecs="avc1.64001f,mp4a.40.2"');
});
test('identifie les paramètres HEVC et refuse une initialisation tronquée', () => {
  const hevc = octets(1, 1, 0x60, 0, 0, 0, 0xb0, 0, 0, 0, 0, 0, 93, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
  const donnees = Buffer.concat([boite('ftyp'), boite('moov', piste('hvc1', boite('hvcC', hevc)), boite('mvex'))]);
  assert.equal(widgets.typeInitialisationCamera(donnees), 'video/mp4; codecs="hvc1.1.6.L93.B0"');
  assert.throws(() => widgets.typeInitialisationCamera(init.subarray(0, -1)));
});
test('tampon à six secondes, accélération légère puis saut près du bord', () => {
  const video = { buffered: { length: 1, start: () => 2, end: () => 10 }, currentTime: 9.25 };
  assert.equal(widgets.ajusterDirectCamera?.(video), 4);
  assert.equal(video.playbackRate, 1.04);
  video.currentTime = 6;
  widgets.ajusterDirectCamera(video);
  assert.equal(video.currentTime, 9.65);
  assert.equal(video.playbackRate, 1);
});
test('un démarrage sans premier fragment se replie sur le HLS et ferme le MP4', async () => {
  class Source extends EventTarget {
    static isTypeSupported() { return true; }
  }
  const video = new FauxLecteur();
  let signal;
  const arreter = widgets.lireDirectCamera(video, '/camera', {
    environnement: { MediaSource: Source, URL: { createObjectURL: () => 'blob:camera', revokeObjectURL() {} } },
    appeler: (_, options) => { signal = options.signal; return new Promise(() => {}); },
    delai: 10,
  });
  try {
    assert.equal(video.src, '');
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(video.src, '/camera/hls/stream.m3u8');
    assert.equal(signal.aborted, true);
  } finally { arreter(); }
  assert.equal(video.src, '');
});

class FauxLecteur extends EventTarget {
  src = '';
  currentTime = 0;
  disableRemotePlayback = false;
  play() { return Promise.resolve(); }
  pause() {}
  load() {}
  removeAttribute() { this.src = ''; }
  canPlayType() { return 'maybe'; }
}

test('assemble un en-tête morcelé, ajoute les données dans l’ordre et relance le MP4 après une coupure', async () => {
  const video = new FauxLecteur();
  const limites = [], ajouts = [], adresses = [], revoquees = [];
  let source, ouverture;
  let appels = 0, finFlux;
  const relance = Promise.withResolvers();
  class Tampon extends EventTarget {
    buffered = { length: 1, start: () => 0 };
    appendBuffer(bloc) {
      ajouts.push(Buffer.from(bloc));
      if (ajouts.length === 2) video.buffered = { length: 1, start: () => 0, end: () => 8 };
      queueMicrotask(() => this.dispatchEvent(new Event('updateend')));
    }
    remove(debut, fin) {
      limites.push([debut, fin]);
      queueMicrotask(() => this.dispatchEvent(new Event('updateend')));
    }
  }
  class Source extends EventTarget {
    static isTypeSupported(type) { return type.includes('avc1.64001f'); }
    addSourceBuffer() { return new Tampon(); }
  }
  Object.defineProperty(video, 'src', {
    set(adresse) {
      adresses.push(adresse);
      ouverture = Promise.resolve().then(() => source.dispatchEvent(new Event('sourceopen')));
    },
  });
  const media = Buffer.concat([boite('moof'), boite('mdat', octets(1, 2))]);
  const arreter = widgets.lireDirectCamera(video, '/camera', {
    environnement: { ManagedMediaSource: Source, URL: {
      createObjectURL: (valeur) => { source = valeur; return 'blob:camera'; },
      revokeObjectURL: (url) => revoquees.push(url),
    } },
    appeler: async (_, { signal }) => {
      appels++;
      if (appels === 2) {
        relance.resolve(signal);
        return new Promise(() => {});
      }
      return new Response(new ReadableStream({
        start(c) {
          finFlux = () => c.close();
          c.enqueue(init.subarray(0, 6));
          c.enqueue(init.subarray(6, 63));
          c.enqueue(Buffer.concat([init.subarray(63), media]));
        },
      }), { headers: { 'Content-Type': 'video/mp4' } });
    },
  });
  try {
    for (let i = 0; i < 10 && !limites.length; i++) await new Promise(setImmediate);
    await ouverture;
    assert.deepEqual(ajouts, [init, media]);
    assert.deepEqual(limites, [[0, 2]]);
    assert.equal(video.currentTime, 7.65);
    assert.deepEqual(adresses, ['blob:camera']);
    assert.equal(video.disableRemotePlayback, true);
    finFlux();
    const signal = await relance.promise;
    assert.deepEqual(revoquees, ['blob:camera']);
    assert.equal(video.disableRemotePlayback, false);
    arreter();
    assert.equal(signal.aborted, true);
    assert.ok(!adresses.includes('/camera/hls/stream.m3u8'));
  } finally { arreter(); }
});
