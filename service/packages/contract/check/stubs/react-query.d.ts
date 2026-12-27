/**
 * `@tanstack/react-query` 의 대역 — service 에는 이 꾸러미가 설치돼 있지 않습니다.
 * 화면의 훅 파일은 응답 형식과 React Query 훅을 한 파일에 적으므로, 형식만 견주려 해도 이 가져오기가 풀려야 합니다.
 * 견주는 것은 응답 형식(interface)뿐이고 훅의 반환 형식은 보지 않으므로 전부 any 로 둡니다.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
export declare const keepPreviousData: any
export declare function useQuery(options: any): any
export declare function useMutation(options: any): any
export declare function useQueryClient(): any
export declare function useInfiniteQuery(options: any): any
export declare function queryOptions(options: any): any
export declare class QueryClient {
  constructor(options?: any)
  [key: string]: any
}
