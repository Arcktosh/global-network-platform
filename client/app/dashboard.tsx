import Link from 'next/link';
import { Fragment, type ReactNode } from 'react';
import type { DashboardData } from '../screens';
import type { Viewer } from '../contracts';

function Status({ value }: { value: string }) {
  const tone = ['verified', 'approved', 'clean', 'completed', 'settled', 'published', 'active'].includes(value)
    ? 'good'
    : ['critical', 'denied', 'failed', 'suspended', 'quarantined'].includes(value)
      ? 'bad'
      : value === 'pending'
        ? 'warn'
        : 'info';
  return (
    <span className={'chip ' + tone}>{value.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase())}</span>
  );
}
function Row({ name, detail, children }: { name: string; detail: string; children: ReactNode }) {
  return (
    <div className="list-row">
      <div className="text-body">
        <h3>{name}</h3>
        <p>{detail}</p>
      </div>
      {children}
    </div>
  );
}
function Empty({ title, description }: { title: string; description?: string }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {description}
    </div>
  );
}
function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>{title}</h2>
        </div>
      </div>
      {children}
    </section>
  );
}
function Metric({
  title,
  value,
  detail,
  symbol,
}: {
  title: string;
  value: string | number | undefined;
  detail: string;
  symbol: string;
}) {
  return (
    <section className="card">
      <div className="statline">
        <p>{title}</p>
        <span className="metric-icon" aria-hidden="true">
          {symbol}
        </span>
      </div>
      <div className="metric">{value ?? '—'}</div>
      <small>{detail}</small>
    </section>
  );
}

export function Dashboard({
  user,
  data,
  t,
  locale,
}: {
  user: Viewer;
  data: DashboardData;
  t: (label: string) => string;
  locale: string;
}) {
  const first = user.name.split(' ')[0];
  const date = (value: string) =>
    value ? new Date(value).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) : '—';
  if (data.role === 'admin') {
    const { counts, tickets } = data;
    const can = (p: string) => user.permissions.includes(p);
    return (
      <>
        <div className="pagehead">
          <div>
            <h1>{t('Back office overview')}</h1>
            <p>{t('Access is limited to your assigned responsibilities.')}</p>
          </div>
        </div>
        <div className="stack">
          <section className="hero card">
            <span className="eyebrow">{user.staff_role || 'Staff'}</span>
            <h2>Good to see you, {first}.</h2>
            <p>Select an authorized workspace from the navigation.</p>
          </section>
          {!!counts.releases && (
            <Link href="/freezes/" prefetch={false} className="frozen-warning">
              {t('Member freezes')} · {counts.releases} {t('Awaiting staff review')} →
            </Link>
          )}
          <div className="grid three">
            {can('tickets.review') && (
              <Metric
                title={t('Pending tickets')}
                value={counts.tickets}
                detail={t('Documents awaiting a decision')}
                symbol="▤"
              />
            )}
            {can('members.read') && (
              <Metric
                title={t('Pending members')}
                value={counts.members}
                detail={t('Awaiting verification')}
                symbol="♙"
              />
            )}
            {can('support.manage') && (
              <Metric
                title={t('Open conversations')}
                value={counts.conversations}
                detail={t('Member support')}
                symbol="✉"
              />
            )}
            {counts.assessments !== undefined && (
              <Metric
                title={t('Compliance cases')}
                value={counts.assessments}
                detail={t('Awaiting independent decision')}
                symbol="◈"
              />
            )}
          </div>
          {can('tickets.review') && (
            <Card title={t('Recent review tickets')}>
              {tickets.length ? (
                tickets.slice(0, 6).map((ticket) => (
                  <Row key={ticket.id} name={ticket.title} detail={ticket.name + ' · ' + date(ticket.created_at)}>
                    <Status value={ticket.status} />
                  </Row>
                ))
              ) : (
                <Empty title={t('No submissions yet')} />
              )}
            </Card>
          )}
        </div>
      </>
    );
  }
  const { asset, compliance, documents, news } = data;
  const schedule = compliance.schedule,
    verified = user.status === 'verified';
  const widgets: Record<string, ReactNode> = {
    vault: (
      <Metric
        title={t('Vault balance')}
        value={asset?.vault}
        detail={asset?.network || t('No asset configured')}
        symbol="◈"
      />
    ),
    payment: (
      <Metric
        title={t('Payment balance')}
        value={asset?.payment}
        detail={t(asset ? 'Available for purchases' : 'No asset configured')}
        symbol="▣"
      />
    ),
    documents: (
      <Metric
        title={t('Required documents')}
        value={data.pending + ' remaining'}
        detail={data.unread + ' unread alerts'}
        symbol="▤"
      />
    ),
    checklist: (
      <Card title={t('Verification checklist')}>
        <Row name={t('Email ownership')} detail={t('Verify your registered email.')}>
          {user.email_verified ? (
            <Status value="verified" />
          ) : (
            <Link prefetch={false} href="/profile/">
              Verify email
            </Link>
          )}
        </Row>
        <Row name={t('Compliance assessment')} detail={t('Independent membership review')}>
          <Status
            value={
              compliance.membership === 'verified' && !compliance.compliance_ready
                ? 'review required'
                : compliance.case?.status || 'not started'
            }
          />
        </Row>
        {documents.length ? (
          documents.map((doc) => (
            <Row key={doc.id} name={doc.title} detail={t(doc.required ? 'Required' : 'Optional')}>
              <Status value={doc.status || 'not submitted'} />
            </Row>
          ))
        ) : (
          <Empty title={t('No active requirements')} />
        )}
      </Card>
    ),
    news: (
      <Card title={t('Recent updates')}>
        {news.length ? (
          news.map((item) => (
            <Row key={item.id} name={item.title} detail={date(item.published_at)}>
              <Link href="/news/" prefetch={false}>
                Read
              </Link>
            </Row>
          ))
        ) : (
          <Empty title={t('You’re up to date')} description={t('New newsletters will appear here.')} />
        )}
      </Card>
    ),
  };
  return (
    <>
      <div className="pagehead">
        <div>
          <h1>{t('Overview')}</h1>
          <p>
            Welcome back, {first}. {new Date().toLocaleDateString(locale, { dateStyle: 'long' })}
          </p>
        </div>
      </div>
      <div className="stack">
        {!data.agreementsCurrent && (
          <div className="alertbox">
            <Link prefetch={false} href="/agreements/">
              Review updated member agreements →
            </Link>
          </div>
        )}
        <section className="hero card">
          <span className="eyebrow">Membership {user.status}</span>
          <h2>{verified ? 'Your account is verified.' : 'Complete your membership verification.'}</h2>
          <p>
            {verified
              ? 'Manage your documents, funds and account preferences securely.'
              : 'Submit your required documents for review before financial services can be unlocked.'}
          </p>
          <Link prefetch={false} className="button" href={verified ? '/funds/' : '/documents/'}>
            {verified ? 'View my funds' : 'Continue verification'} →
          </Link>
        </section>
        {(schedule?.stage === 'expired' || schedule?.stage === 'due_soon') && (
          <div className="alertbox">
            <strong>
              {schedule.stage === 'expired' ? 'Membership review expired' : 'Membership review due soon'}
            </strong>{' '}
            · {date(schedule.deadline)} ·{' '}
            <Link prefetch={false} href="/documents/">
              Review documents
            </Link>
          </div>
        )}
        <div className="actions">
          <Link prefetch={false} href="/preferences/">
            Customize dashboard
          </Link>
        </div>
        <div className="grid dashboard-layout">
          {data.widgets.map((code) =>
            Object.hasOwn(widgets, code) ? <Fragment key={code}>{widgets[code]}</Fragment> : null
          )}
        </div>
      </div>
    </>
  );
}
