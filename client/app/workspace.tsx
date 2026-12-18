import Link from 'next/link';
import { Dashboard } from './dashboard';
import { useEffect, useLayoutEffect, useRef, useState, memo } from 'react';
import type { NavItem } from '../contracts';
import type { Workspace } from '../screens';
import { groups, paths } from '../navigation';
import { Identity } from './brand';

function Icon({ name }: { name: string }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
const normalize = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

// These feature renderers produce escaped HTML. Keep React updates to the
// navigation from replacing an in-progress form or resetting its focus.
const Feature = memo(function Feature({ content }: { content: string }) {
  return <div className="feature-view" dangerouslySetInnerHTML={{ __html: content }} />;
});

export function WorkspaceScreen({ nav, view, user, brand, content, t }: Workspace) {
  const [query, setQuery] = useState('');
  const [drawer, setDrawer] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const links = useRef<HTMLElement>(null);
  const term = normalize(query.trim());
  const visible = nav.filter((item) => normalize(t(item[2])).includes(term));
  const quick = visible.filter(([id]) => id === 'dashboard' || id === 'protection');
  const sections = groups(visible, user.role);
  const link = ([id, , label]: NavItem, symbol?: string) => (
    <Link
      prefetch={false}
      key={id}
      className={'nav-item' + (id === view ? ' active' : '')}
      aria-current={id === view ? 'page' : undefined}
      href={'/' + id + '/'}
      onClick={() => {
        if (drawer) menu.current?.close();
      }}
    >
      {symbol && <Icon name={symbol} />}
      {t(label)}
    </Link>
  );
  useEffect(() => {
    const mobile = matchMedia('(max-width:760px)');
    const close = () => menu.current?.close();
    function shortcut(event: KeyboardEvent) {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === 'k' &&
        !document.querySelector('dialog[open]:not(.drawer)')
      ) {
        event.preventDefault();
        if (mobile.matches && !menu.current?.open) setDrawer(true);
        else {
          search.current?.focus();
          search.current?.select();
        }
      }
    }
    document.addEventListener('keydown', shortcut);
    mobile.addEventListener('change', close);
    return () => {
      document.removeEventListener('keydown', shortcut);
      mobile.removeEventListener('change', close);
    };
  }, []);
  useLayoutEffect(() => {
    if (drawer) {
      menu.current?.showModal();
      search.current?.focus();
    }
    const active = links.current?.querySelector<HTMLElement>('.active');
    if (
      active &&
      links.current &&
      active.getBoundingClientRect().bottom > links.current.getBoundingClientRect().bottom
    )
      links.current.scrollTop = active.offsetTop - 45;
  }, [drawer]);
  const sidebar = (
    <aside className="sidebar">
      <Identity brand={brand} />
      <div className="nav-tools">
        <label>
          <Icon name="search" />
          <input
            id="find-page"
            ref={search}
            type="search"
            autoComplete="off"
            placeholder={t('Find a page')}
            aria-label={t('Find a page')}
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && term) {
                e.preventDefault();
                links.current?.querySelector<HTMLAnchorElement>('a.nav-item')?.click();
              }
              if (e.key === 'Escape' && query) {
                e.preventDefault();
                setQuery('');
              }
            }}
          />
        </label>
        <button
          type="button"
          className="close-nav"
          aria-label={t('Close navigation')}
          onClick={() => menu.current?.close()}
        >
          <Icon name="close" />
        </button>
      </div>
      <nav ref={links} aria-label={t(user.role === 'admin' ? 'Back office' : 'Workspace')}>
        {quick.map((n) => link(n, n[0] === 'dashboard' ? 'home' : 'shield'))}
        {sections.map(([name, symbol, items]) => (
          <details key={name} className="nav-group" open={!!term || items.some((n) => n[0] === view)}>
            <summary>
              <Icon name={symbol} />
              {t(name)}
              <Icon name="arrow" />
            </summary>
            {items.map((n) => link(n))}
          </details>
        ))}
        {!visible.length && (
          <p className="no-links" role="status">
            {t('No matching pages')}
          </p>
        )}
      </nav>
      <div className="side-bottom">
        <div className="chip good">{t('Secure session')}</div>
        <p>{t('Manage your access in profile settings.')}</p>
      </div>
    </aside>
  );
  return (
    <>
      <a className="skip-link" href="#content" data-click="skip-content">
        {t('Skip to main content')}
      </a>
      <div className="shell">
        {!drawer && sidebar}
        <div className="main">
          <header className="topbar">
            <div className="toolbar">
              <button
                className="menu-toggle"
                ref={toggle}
                aria-controls="nav-drawer"
                aria-label={t('Open navigation')}
                aria-expanded={drawer}
                onClick={() => setDrawer(true)}
              >
                ☰
              </button>
              <span className="crumb">{t(nav.find((n) => n[0] === view)?.[2] || 'Workspace')}</span>
            </div>
            <div className="top-right">
              <Link
                prefetch={false}
                href="/protection/"
                className="safety-link"
                aria-label={t('Account protection')}
                title={t('Account protection')}
              >
                <Icon name="shield" />
              </Link>
              {user.role === 'member' ? (
                <Link prefetch={false} href="/alerts/" aria-label={t('Alerts')}>
                  <Icon name="bell" />
                </Link>
              ) : (
                <span className="chip info">{user.staff_role || 'Administrator'}</span>
              )}
              <Link prefetch={false} className="avatar" href="/profile/">
                <span className="avatar-circle">{user.name.slice(0, 2).toUpperCase()}</span>
                <span className="top-user">
                  {user.name}
                  <small>{t(user.role === 'admin' ? 'Administrator' : 'Member')}</small>
                </span>
              </Link>
              <button className="link-button" data-click="logout">
                {t('Sign out')}
              </button>
            </div>
          </header>
          <main className="container" id="content" tabIndex={-1}>
            {user.spending_frozen && (
              <Link prefetch={false} className="frozen-warning" href="/protection/">
                <Icon name="shield" />
                {t('Spending frozen')} · {t('Account protection')} →
              </Link>
            )}
            {typeof content === 'string' ? (
              <Feature content={content} />
            ) : (
              <Dashboard
                data={content}
                user={user}
                t={t}
                locale={user.locale || brand.default_locale || 'en-ZA'}
              />
            )}
          </main>
        </div>
      </div>
      <dialog
        id="nav-drawer"
        ref={menu}
        className="drawer"
        aria-label={t('Open navigation')}
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
        onClose={() => {
          setDrawer(false);
          setQuery('');
          toggle.current?.focus({ preventScroll: true });
        }}
      >
        {drawer && sidebar}
      </dialog>
    </>
  );
}
