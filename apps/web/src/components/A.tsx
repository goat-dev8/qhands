import { Link, useInRouterContext } from 'react-router-dom';
import type { ReactNode } from 'react';

/** An internal link that works inside the app (client routing) and in the prerendered static HTML (plain anchor). */
export function A({ to, children, className = '', title }: { to: string; children: ReactNode; className?: string; title?: string }) {
  const inRouter = useInRouterContext();
  return inRouter ? <Link to={to} className={className} title={title}>{children}</Link> : <a href={to} className={className} title={title}>{children}</a>;
}
export const Ext = ({ href, children, className = 'underline decoration-line underline-offset-4 hover:decoration-signal' }: { href: string; children: ReactNode; className?: string }) =>
  <a href={href} target="_blank" rel="noreferrer" className={className}>{children}<span aria-hidden> ↗</span></a>;
