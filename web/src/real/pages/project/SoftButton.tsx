import type { ComponentProps } from 'react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'

/**
 * 막힌 동안에도 초점을 잃지 않는 단추. disabled 로 막으면 누른 단추에서 초점이 사라져 키보드로 이어서 할 수 없다.
 * 막힌 동안 누른 것은 듣지 않는다(폼의 보내기 단추면 보내지도 않는다).
 */
export function SoftButton({ blocked, onClick, className, ...props }: Omit<ComponentProps<typeof Button>, 'disabled' | 'aria-disabled'> & { blocked: boolean }) {
  return (
    <Button
      {...props}
      aria-disabled={blocked || undefined}
      className={cn('aria-disabled:cursor-default aria-disabled:opacity-50', className)}
      onClick={(event) => {
        if (blocked) event.preventDefault()
        else onClick?.(event)
      }}
    />
  )
}
