import type { Brand } from '../screens';
export function Identity({ brand }: { brand: Brand }) {
  return (
    <div className="brand">
      {brand.has_logo ? (
        <img className="brand-logo" src="/api/branding/logo" alt="" />
      ) : (
        <span className="brand-mark" aria-hidden="true">
          {brand.display_name.slice(0, 1).toUpperCase()}
        </span>
      )}
      <span>
        {brand.display_name}
        <small>{brand.member_label}</small>
        {brand.contact && <small>{brand.contact}</small>}
      </span>
    </div>
  );
}
