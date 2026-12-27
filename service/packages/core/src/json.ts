/** JSON 으로 적을 수 있는 값. 작업의 내용(payload)과 스레드 사이 메시지에 씁니다 */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }
export type JsonObject = { [key: string]: JsonValue }
