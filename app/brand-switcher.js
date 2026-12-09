"use client";

export default function BrandSwitcher({ brands, current }) {
  return (
    <label className="brand-switch">
      <span>Brand</span>
      <select value={current} onChange={(e) => { window.location.href = `/${e.target.value}`; }}>
        {brands.map((b) => <option key={b.slug} value={b.slug}>{b.name}</option>)}
      </select>
    </label>
  );
}
