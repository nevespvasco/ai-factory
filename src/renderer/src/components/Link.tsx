import type { AnchorHTMLAttributes } from 'react'
import { routeHref, type Route } from '@/lib/router'

interface LinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  to: Route
}

export function Link({ to, children, ...rest }: LinkProps) {
  return (
    <a href={routeHref(to)} {...rest}>
      {children}
    </a>
  )
}
