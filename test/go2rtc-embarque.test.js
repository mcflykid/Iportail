import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { configGo2rtcEmbarque, creerProcessusGo2rtc, creerRelaisEmbarque } from '../server/prive/sources/go2rtc-embarque.js';

test('le processus prototype utilise une configuration privée et un arrêt normal', async () => {
  let argumentsEnfant;
  const sources={chambre:'rtsp://camera.invalid/flux'};
  const { api, rtsp, webrtc, app, streams } = JSON.parse(configGo2rtcEmbarque(sources));
  assert.equal(api.listen,'127.0.0.1:1986');
  assert.equal(rtsp.listen,'');
  assert.equal(webrtc.listen,'');
  assert.ok(app.modules.includes('exec'));
  assert.ok(app.modules.includes('ffmpeg'));
  assert.deepEqual(JSON.parse(configGo2rtcEmbarque(sources)).exec.allow_paths, ['ffmpeg']);
  assert.deepEqual(streams,sources);
  const enfant=new EventEmitter();
  enfant.kill=(signal)=>{assert.equal(signal,'SIGTERM'); queueMicrotask(()=>enfant.emit('exit')); };
  const processus=creerProcessusGo2rtc({binaire:'/prototype/go2rtc',sources,lancer(...a){
    argumentsEnfant=a;
    queueMicrotask(()=>enfant.emit('spawn'));
    return enfant;
  }});
  await Promise.all([processus.demarrer(),processus.demarrer()]);
  assert.deepEqual(argumentsEnfant[1],[]);
  assert.doesNotMatch(JSON.stringify(argumentsEnfant),/camera.invalid/);
  await processus.arreter();
});

test('le relais local sert une liste et son segment de démonstration', async () => {
  const chemin=[];
  const processus={origine:'http://127.0.0.1:1986',async demander(p){
    chemin.push(p);
    const liste=p.startsWith('/api/stream.m3u8');
    return new Response(liste?'#EXTM3U\nhls/playlist.m3u8?id=demo123\n':Buffer.from([1,2,3]),{headers:{
      'content-type':liste?'application/vnd.apple.mpegurl':'video/mp4',
    }});
  }};
  const lire=creerRelaisEmbarque(processus,['chambre'],{spectateur:()=> 'session-fictive'});
  const reponse=()=>Object.assign(new EventEmitter(), { writeHead(s,h){this.statut=s;this.enTetes=h;},end(b){this.corps=b;} });
  const erreur=(res,statut)=>{res.statut=statut;};
  const liste=reponse(), segment=reponse();
  await lire('chambre','stream.m3u8',new URLSearchParams(),liste,erreur);
  assert.equal(liste.statut,200);
  const id = new URLSearchParams(liste.corps.toString().trim().split('?')[1]).get('id');
  await lire('chambre','hls/segment.m4s',new URLSearchParams({id,n:'1'}),segment,erreur);
  assert.equal(segment.statut,200);
  assert.doesNotMatch(liste.corps.toString(),/127\.0\.0\.1|chambre|demo123/);
  assert.equal(chemin.length,2);
  assert.equal(chemin[1], '/api/hls/segment.m4s?id=demo123&n=1');
});

test('le relais HLS refuse les manifestes contenant une destination ou un commentaire amont', async () => {
  const processus = { origine: 'http://127.0.0.1:1986' };
  const lire = creerRelaisEmbarque(processus, ['chambre'], { spectateur: () => 'session-fictive' });
  for (const ligne of ['https://camera.invalid/piste', '# commentaire rtsp://camera.invalid/flux',
    '#EXT-X-KEY:METHOD=AES-128,URI="https://camera.invalid/cle"']) {
    processus.demander = async () => new Response('#EXTM3U\n' + ligne + '\nhls/playlist.m3u8?id=demo123',
      { headers: { 'content-type': 'application/vnd.apple.mpegurl' } });
    const res = new EventEmitter();
    await lire('chambre', 'stream.m3u8', new URLSearchParams(), res, (r, statut) => { r.statut = statut; });
    assert.equal(res.statut, 503);
  }
});
