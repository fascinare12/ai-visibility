"use client";

const ADD = "__add__";

export default function BrandSwitcher({ brands, current }) {
  return (
    <label className="brand-switch">
      <span>Brand</span>
      <select
        value={current}
        onChange={(e) => {
          window.location.href = e.target.value === ADD ? "/brands/new" : `/${e.target.value}`;
        }}
      >
        {brands.map((b) => <option key={b.slug} value={b.slug}>{b.name}</option>)}
        <option disabled>──────────</option>
        <option value={ADD}>+ Add a brand…</option>
      </select>
    </label>
  );
}
