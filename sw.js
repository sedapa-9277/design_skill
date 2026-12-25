// 예전 온라인 출석부의 서비스 워커를 정리한다.
// 첫 주소는 이제 앱 버전(local/)으로 넘어가므로, 폰에 남은 예전 캐시를 지우고 스스로 등록을 해제한다.
// 예전에 설치된 폰이 이 파일을 받아야 정리되므로 파일을 지우지 말 것. local/의 캐시는 건드리지 않는다.
self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('attendance-shell-')).map((k) => caches.delete(k))))
      .then(() => self.registration.unregister())
  );
});
