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
  const requiredDocuments = documents.filter((doc) => doc.required),
    approvedDocuments = requiredDocuments.filter((doc) => doc.status === 'approved').length,
    pendingDocuments = requiredDocuments.length - approvedDocuments,
    documentProgress = requiredDocuments.length
      ? Math.round((approvedDocuments / requiredDocuments.length) * 100)
      : 0,
    documentSummary = requiredDocuments.length
      ? `${approvedDocuments} of ${requiredDocuments.length} required documents approved`
      : t('No requirements configured'),
    outstandingDocuments = requiredDocuments.filter((doc) => doc.status !== 'approved').slice(0, 4);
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
        value={pendingDocuments + ' remaining'}
        detail={data.unread + ' unread alerts'}
        symbol="▤"
      />
    ),
    checklist: (
      <Card title={t('Verification checklist')}>
        <section className="member-progress" aria-label={t('Required document review progress')}>
          <div className="member-progress-copy">
            <div>
              <small>{t('Required documents')}</small>
              <strong>{documentSummary}</strong>
            </div>
            <span>{requiredDocuments.length ? `${documentProgress}%` : '—'}</span>
          </div>
          <progress max={100} value={documentProgress} aria-label={documentSummary} />
        </section>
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
        {outstandingDocuments.length ? (
          outstandingDocuments.map((doc) => (
            <Row
              key={doc.id}
              name={doc.title}
              detail={doc.status === 'pending' ? 'Submitted for review' : t('Required')}
            >
              <Status value={doc.status || 'not submitted'} />
            </Row>
          ))
        ) : requiredDocuments.length ? (
          <Row name={t('Required documents')} detail="All required documents are approved.">
            <Status value="approved" />
          </Row>
        ) : (
          <Empty title={t('No requirements configured')} />
        )}
        <Link className="member-checklist-link" prefetch={false} href="/documents/">
          {t('View all documents')} <span aria-hidden="true">→</span>
        </Link>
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
        <nav className="dashboard-shortcuts" aria-label={t('Quick links')}>
          <Link className="dashboard-shortcut" prefetch={false} href="/documents/">
            <span className="shortcut-icon" aria-hidden="true">▤</span>
            <span className="shortcut-copy">
              <strong>{t('Documents')}</strong>
              <small>{t('Document checklist')}</small>
            </span>
            <span className="shortcut-arrow" aria-hidden="true">→</span>
          </Link>
          <Link className="dashboard-shortcut" prefetch={false} href="/history/">
            <span className="shortcut-icon" aria-hidden="true">↔</span>
            <span className="shortcut-copy">
              <strong>{t('Payment history')}</strong>
              <small>Recent payments and transfers</small>
            </span>
            <span className="shortcut-arrow" aria-hidden="true">→</span>
          </Link>
          <Link className="dashboard-shortcut" prefetch={false} href="/profile/">
            <span className="shortcut-icon" aria-hidden="true">⚙</span>
            <span className="shortcut-copy">
              <strong>{t('Profile & security')}</strong>
              <small>Profile and sign-in settings</small>
            </span>
            <span className="shortcut-arrow" aria-hidden="true">→</span>
          </Link>
        </nav>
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
