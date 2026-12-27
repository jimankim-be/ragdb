import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ApiError, api } from '@/api/client'
import { toQueryString } from '@/api/query'

/**
 * 받은 메일(/api/v1/mail).
 * 형식의 원본은 service/packages/contract/src/v1/mail.ts 의 zod 스키마이고, 여기 것은 손으로 옮긴 사본이다.
 */

export interface MailRow {
  itemId: string
  subject: string
  /** 메일에 적힌 그대로(이름 <주소>) */
  from: string
  to: string
  cc: string
  sentAt: string | null
  attachments: number
  path: string
  /** 본문이 격리돼 가려져 있으면 true */
  held: boolean
}

export interface MailListResponse {
  total: number
  limit: number
  offset: number
  rows: MailRow[]
}

export interface MailLink {
  itemId: string
  subject: string
  from: string
  sentAt: string | null
}

export interface MailDetail {
  mail: MailRow
  mailbox: { itemId: string; path: string } | null
  attachments: Array<{ itemId: string; fileName: string; sizeBytes: number; vanished: boolean }>
  replyTo: MailLink | null
  replies: MailLink[]
}

export interface MailQuery {
  q?: string
  limit: number
  offset: number
}

export const mailKeys = {
  list: (query: MailQuery) => ['real', 'mail', query] as const,
  detail: (itemId: string) => ['real', 'mail-detail', itemId] as const,
}

export function useMailList(query: MailQuery) {
  return useQuery({
    queryKey: mailKeys.list(query),
    queryFn: () => api.get<MailListResponse>(`/v1/mail${toQueryString(query)}`),
    placeholderData: keepPreviousData,
  })
}

/** 자료가 메일이면 머리와 첨부를, 메일이 아니면(404) null 을 준다 */
export function useMailDetail(itemId: string, enabled: boolean) {
  return useQuery({
    queryKey: mailKeys.detail(itemId),
    queryFn: async (): Promise<MailDetail | null> => {
      try {
        return await api.get<MailDetail>(`/v1/mail/${encodeURIComponent(itemId)}`)
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null
        throw error
      }
    },
    enabled: enabled && itemId !== '',
    retry: false,
  })
}
