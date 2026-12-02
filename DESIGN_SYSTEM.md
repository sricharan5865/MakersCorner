# AI Talent Recruitment Platform — Design System & UI Spec

Use this document as context (or System Instructions) in **Google AI Studio** so any newly generated pages or components match the existing UI, color palette, typography, and component patterns.

---

## 1. Tech Stack
- **Framework:** React 19 + TypeScript 5.7 + Vite 8
- **Styling:** Tailwind CSS v4 (`@import 'tailwindcss';`) + CSS custom properties in `src/index.css`
- **Icons:** `lucide-react`
- **Routing:** `react-router`

---

## 2. Typography
Loaded via Google Fonts in `src/index.css`:
```css
@import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Inter:wght@400;500;600;700&family=Manrope:wght@600;700;800&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap');
```
- **Headings (`h1, h2, h3, h4`):** `'Plus Jakarta Sans', 'Manrope', sans-serif` with `letter-spacing: -0.028em`
- **Body & UI:** `'Inter', -apple-system, BlinkMacSystemFont, 'DM Sans', sans-serif`

---

## 3. Color Palette & CSS Variables

Always use CSS variables instead of hardcoded hex colors so **Light Mode** (`:root`) and **Dark Mode** (`[data-theme="dark"]`) work automatically.

### Light Mode (`:root`)
```css
:root {
  --ink: #0f172a;
  --muted: #475569;
  --faint: #64748b;
  --canvas: #f5f7fa;
  --surface: #ffffff;
  --surface-2: #f8fafc;
  --surface-glass: rgba(255, 255, 255, 0.82);
  --border: rgba(15, 23, 42, 0.08);
  --border-strong: rgba(15, 23, 42, 0.14);

  --primary: #2563eb;
  --primary-hover: #1d4ed8;
  --primary-soft: #eff4ff;

  --purple: #7c3aed;
  --purple-soft: #f5f3ff;

  --green: #059669;
  --green-soft: #ecfdf5;

  --amber: #d97706;
  --amber-soft: #fffbeb;

  --red: #e11d48;
  --red-soft: #fff1f2;

  --shadow: 0 1px 2px rgba(15, 23, 42, 0.04), 0 4px 16px -6px rgba(15, 23, 42, 0.06);
  --shadow-hover: 0 4px 12px rgba(15, 23, 42, 0.05), 0 18px 36px -8px rgba(15, 23, 42, 0.09);
  --sidebar-width: 264px;
}
```

### Dark Mode (`[data-theme="dark"]`)
```css
[data-theme="dark"] {
  --ink: #f8fafc;
  --muted: #94a3b8;
  --faint: #64748b;
  --canvas: #090d16;
  --surface: #111827;
  --surface-2: #1e293b;
  --surface-glass: rgba(17, 24, 39, 0.82);
  --border: rgba(255, 255, 255, 0.08);
  --border-strong: rgba(255, 255, 255, 0.15);

  --primary: #3b82f6;
  --primary-hover: #60a5fa;
  --primary-soft: rgba(59, 130, 246, 0.16);

  --purple: #a78bfa;
  --purple-soft: rgba(167, 139, 250, 0.15);

  --green: #34d399;
  --green-soft: rgba(52, 211, 153, 0.15);

  --amber: #fbbf24;
  --amber-soft: rgba(251, 191, 36, 0.15);

  --red: #fb7185;
  --red-soft: rgba(251, 113, 133, 0.15);

  --shadow: 0 2px 6px rgba(0, 0, 0, 0.3), 0 14px 32px -8px rgba(0, 0, 0, 0.45);
  --shadow-hover: 0 8px 20px rgba(0, 0, 0, 0.4), 0 20px 40px -8px rgba(0, 0, 0, 0.55);
}
```

---

## 4. Reusable CSS Classes (`src/index.css`)

- **Buttons:** `.btn` (base, `min-height: 38px`, `border-radius: 10px`, `font-size: 13px`, `font-weight: 600`)
  - Variants: `.btn-primary`, `.btn-secondary`, `.btn-ghost`, `.btn-danger`
- **Inputs:** `.input` (`height: 42px`, `border-radius: 10px`), `.textarea` (`min-height: 132px`, `border-radius: 10px`)
- **Cards:** `.card` (`background: var(--surface)`, `border: 1px solid var(--border)`, `border-radius: 16px`, `box-shadow: var(--shadow)`), `.clickable-card`, `.clickable-row`
- **Badges:** `.badge` (`border-radius: 999px`, `font-size: 11.5px`, `font-weight: 600`)
  - Tones: `.badge-blue`, `.badge-green`, `.badge-purple`, `.badge-amber`, `.badge-red`
- **Avatars:** `.avatar` + `.avatar-sm` (`32px`), `.avatar-md` (`42px`), `.avatar-lg` (`68px`)
- **Progress bars:** `.progress` (`height: 7px`, `border-radius: 999px`) + `.progress-blue`, `.progress-purple`, `.progress-green`
- **Sidebar shell:** `.sidebar` (`#0b1120` dark background, `264px` width, `#cbd5e1` text)

---

## 5. React UI Primitives (`src/components/ui.tsx`)

Import and reuse these components when building new pages:
- `<Button variant="primary" | "secondary" | "ghost" | "danger" />`
- `<Input />` and `<Select />`
- `<Card id={} className="" onClick={} />`
- `<Badge tone="neutral" | "blue" | "green" | "amber" | "purple" | "red" />`
- `<Avatar name="Full Name" size="sm" | "md" | "lg" />`
- `<Progress value={0..100} tone="blue" | "purple" | "green" />`
- `<Modal open={} onClose={} title="" footer={} />`
- `<EmptyState icon={} title="" description="" action={} />`

### App Shell (`src/components/layout/AppShell.tsx`)
Supports 3 layout modes persisted in `localStorage` (`tn-nav-layout`):
- `topnav` (Apple/Stripe-style top navigation)
- `dock` (macOS/visionOS-style floating dock)
- `sidebar` (Linear/Notion-style collapsible dark sidebar)

---

## 6. Copy-Paste System Prompt for Google AI Studio

```text
You are building additional pages for an existing React 19 + TypeScript + Tailwind CSS v4 web app ("AI Talent Recruitment Platform").

Follow the attached DESIGN_SYSTEM.md strictly:
1. Never hardcode colors for backgrounds, text, or borders — use the CSS variables (`var(--canvas)`, `var(--surface)`, `var(--surface-2)`, `var(--ink)`, `var(--muted)`, `var(--faint)`, `var(--border)`, `var(--primary)`, `var(--purple)`, `var(--green)`, `var(--amber)`, `var(--red)`, etc.) so both light mode and `[data-theme="dark"]` work seamlessly.
2. Use `'Plus Jakarta Sans', 'Manrope', sans-serif` for headings and `'Inter', 'DM Sans', sans-serif` for body text.
3. Reuse the existing UI primitives from `src/components/ui.tsx` (`Button`, `Input`, `Select`, `Card`, `Badge`, `Avatar`, `Progress`, `Modal`, `EmptyState`) and `lucide-react` icons.
4. Match the visual density, 16px card radius, 10px button/input radius, and pill badges shown in the screenshots.
5. Output clean TypeScript React components ready to drop into `src/pages/`.
```
