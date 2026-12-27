/**
 * 이 출처에 남아 있는 Service Worker 를 모두 지운다. 하나라도 지웠으면 true.
 *
 * 이 앱은 Service Worker 를 쓰지 않는다. 같은 주소(포트)에서 다른 개발 서버가 돈 적이 있으면 그때 등록된 일꾼이 남아
 * 요청을 가로챌 수 있다. 남의 응답이 이 화면에 나올 길을 코드로 닫는다.
 * serviceWorker 가 없는 환경에서는 건너뛴다.
 */
export async function clearServiceWorkers(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) || !navigator.serviceWorker) return false
  try {
    const registrations = await navigator.serviceWorker.getRegistrations()
    const results = await Promise.all(registrations.map((registration) => registration.unregister()))
    return results.some(Boolean)
  } catch {
    return false
  }
}
