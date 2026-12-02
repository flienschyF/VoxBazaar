# Audit tampilan Loading, Kosong, dan Error — kondisi SEBELUM perbaikan

Branch: `feature/viany-loading-empty-error` · Dibuat dari `main` @ `0e3f899` · 30 Nov 2026
Cakupan: `apps/web` saja. Catatan ini hanya mencatat keadaan sekarang; belum ada kode yang diubah.

## 1. Komponen bersama (dipakai di banyak halaman)

| Komponen | File | Cara tampil |
| --- | --- | --- |
| `LoadingGrid` | `src/components/ui.jsx` | Kotak abu-abu (skeleton) berbentuk kartu produk, default 8 buah (`.vb-skeleton-grid`). |
| `LoadingBlock` | `src/components/ui.jsx` | Spinner kecil + teks, default "Loading…" (`.vb-app-loading`). |
| `ErrorState` | `src/components/ui.jsx` | Kartu dengan ikon + judul + pesan + tombol. Judul hanya punya 3 pilihan: offline (`NETWORK_ERROR`) → "You appear to be offline"; 404 → "We couldn't find that" + tombol "Browse the marketplace"; **semua error lain → "Something went wrong"** + "Try again". |
| `EmptyState` | `src/components/ui.jsx` | Kartu ikon + judul + teks + tombol opsional (`.vb-message`, sama dengan ErrorState). |
| `Async` | `src/components/ui.jsx` | Pembungkus `useResource()`: loading → `LoadingBlock`, error → `ErrorState`, sukses → isi. |
| `FormAlert` | `src/components/ui.jsx` | Kotak merah berisi `error.message` mentah untuk error form/aksi. |
| `RequireRole` | `src/components/Guards.jsx` | "Checking your account…" (LoadingBlock) selama sesi dicek, lalu redirect ke `/login`. |
| `useResource` | `src/lib/useResource.js` | Sumber status `loading / error / data` untuk hampir semua halaman. |
| Klien API | `src/api/client.js` | Pesan error cadangan "Something went wrong. Please try again." bila API tidak mengirim pesan. |
| Halaman 404 | `app/not-found.jsx` → `NotFound` di `src/views/Help` | "We couldn't find that page" + tombol kembali. |

Tidak ada file `loading.jsx` / `error.jsx` bawaan Next.js di folder `app/` — semua status dibuat manual di komponen.

## 2. Toko pembeli (storefront)

| Halaman | File | Loading | Kosong | Error |
| --- | --- | --- | --- | --- |
| Home `/` | `src/views/Home.tsx` | `CardSkeletons` lokal (kategori, produk baru, toko unggulan) | — | **Tidak ada.** Jika API gagal, bagian produk/toko hanya jadi kosong tanpa pesan. |
| Shop All `/products` | `src/views/Products.tsx` | Daftar lama diredupkan (`opacity-60`); muat pertama tanpa skeleton | `EmptyState` (tidak ada hasil) | `ErrorState` → judul **dan** pesan sama-sama "Something went wrong" (dobel). |
| Produk `/product/[slug]` | `src/views/Product.tsx` | `Async` → LoadingBlock | "No reviews yet" | `ErrorState` judul "This item isn't available" + "Something went wrong. Please try again." (API mati terlihat seperti produk hilang). |
| Toko `/shop/[slug]` | `src/views/Shop.tsx` | `LoadingGrid count=6` | "No items in this collection yet" | `ErrorState` |
| Bag `/cart` | `src/views/Cart.tsx` | "Loading your bag…" | `EmptyState` "Your bag is empty" + Shop All | `ErrorState` |
| Checkout `/checkout` | `src/views/Checkout.tsx` | "Loading secure payment options…", "Loading your order…" | `EmptyState` (bag kosong) | `ErrorState` + `FormAlert` |
| Akun / Saved / Messages `/account/*` | `src/views/Account.jsx` | `LoadingGrid count=1/2` | "No orders yet", "Nothing saved yet", "No messages yet" | `ErrorState` |
| Ulasan (komponen) | `src/components/Reviews.jsx` | — | "No reviews yet" | — |

## 3. My Shop Dashboard (`/studio`)

| Halaman | File | Loading | Kosong | Error |
| --- | --- | --- | --- | --- |
| Overview | `src/seller/Overview.tsx` | `Async` | "No orders yet", "No reviews yet" | `Async` → ErrorState |
| Products | `src/seller/Products.tsx` | `Async`, "Uploading…" | "No products yet" | ErrorState + FormAlert |
| Orders | `src/seller/Orders.tsx` | `Async` | "No orders here yet" | ErrorState |
| Payouts | `src/seller/Payouts.tsx` | `Async` | "No earnings yet" | ErrorState |
| Booth, Settings, Shipping | `Booth.tsx`, `Settings.tsx`, `Shipping.tsx` | `Async`, "Saving…/Uploading…" | — | ErrorState + FormAlert |
| Reviews, Messages, Verification | `SellerPages.tsx` | `Async` | "No reviews yet" | ErrorState |

## 4. Marketplace Admin (`/admin`)

| Halaman | File | Loading | Kosong | Error |
| --- | --- | --- | --- | --- |
| Overview | `src/admin/Overview.tsx` | `Async` + teks "Loading…" polos di panel | "No orders yet. They appear here…" | `ErrorState` per panel |
| Orders | `src/admin/Orders.tsx` | "Searching…" | "No orders yet" | `Async` |
| Sellers | `src/admin/Sellers.tsx` | `Async` | — (tidak ada pesan kosong khusus) | `Async` + `FormAlert` di dialog |
| Products (Listings) | `src/admin/Listings.tsx` | `Async` | — | `Async` |
| Reports | `src/admin/Reports.tsx` | "Loading…" | "No reviews yet" | `Async` |
| Settings | `src/admin/Settings.tsx` | "Loading…", "Listing not found" | — | `Async` |
| Audit | `src/admin/Audit.tsx` | `Async` | "No activity recorded yet" | `Async` |
| Users / Categories / Finance | `src/admin/AdminPages.jsx` | `Async` | — | `Async`; Users punya pesan khusus "Your staff session expired. Sign in again…" (`src/lib/adminUserChange.js`) |

## 5. Bug: Marketplace Admin menampilkan "Something went wrong" saat sesi admin habis

**Gejala:** admin yang lama diam (±30 menit) lalu membuka/menyimpan sesuatu melihat kartu "Something went wrong" + "Try again". Menekan Try again tidak membantu, dan admin tidak diarahkan ke halaman login.

**Penyebab (dari kode):**
1. Admin punya **dua** sesi: sesi login biasa (cookie `vb_refresh`) dan **sesi staf** (cookie `vb_staff`). Sesi staf habis bila tidak dipakai 30 menit (`last_used_at < now() - interval '30 minutes'` di `apps/api/db/migrations/0008_staff_identity_additive.sql`). API lalu menjawab `401 STAFF_REAUTH` "Staff reauthentication is required." (`apps/api/src/routes/admin.ts`, `boundStaffCredential` dan `PATCH /api/admin/users/:id`; juga `src/lib/database-contract.ts`).
2. Di web, `request()` (`src/api/client.js`) melihat 401 dan mencoba refresh. Refresh **berhasil** karena sesi login biasa masih hidup, lalu request diulang — dan tetap 401 karena sesi staf yang mati, bukan sesi login.
3. Karena refresh berhasil, `onAuthLost` tidak dipanggil, jadi `user` di `src/state/session.jsx` tetap terisi. `RequireRole` (`src/components/Guards.jsx`) menganggap admin masih login → **tidak ada redirect ke `/login`**.
4. Error 401 itu masuk ke `useResource` → `Async` → `ErrorState`. `ErrorState` hanya mengenali offline dan 404, jadi 401 (dan juga 403) jatuh ke judul **"Something went wrong"**. Tombol "Try again" mengulang request yang pasti gagal lagi.
5. Untuk aksi di dialog (mis. review seller di `src/admin/Sellers.tsx`) error yang sama tampil lewat `FormAlert` sebagai teks mentah. Hanya halaman Users yang sudah punya penanganan khusus (`adminUserChangeError`) dengan tombol "Sign in again".

**Arah perbaikan (untuk langkah berikutnya, belum dikerjakan):** `ErrorState` mengenali 401/`STAFF_REAUTH` ("Your session expired" + tombol Sign in again ke `/login?next=…`) dan 403 ("You don't have access"); pertimbangkan agar klien tidak me-refresh untuk `STAFF_REAUTH`.

## 6. Masalah lain yang ditemukan

- Home tidak punya tampilan error sama sekali (lihat tabel 2).
- Shop All: judul dan isi error identik ("Something went wrong" dua kali).
- Halaman produk: saat API mati, tampil "This item isn't available" — menyesatkan.
- Loading tidak seragam: skeleton (Home, Shop, Account), spinner (Async), dan teks "Loading…" polos (panel Admin Overview, Reports, Settings).
- `ErrorState` untuk 404 selalu mengarah ke "Browse the marketplace" (`/products`), juga di dalam Admin/Studio.
- Admin Sellers/Listings tidak punya pesan "kosong" khusus.

## 7. Screenshot

Folder: `docs/screenshots/states-before/` — format `<halaman>-<hp|tablet|desktop>.png` (390×844, 820×1180, 1440×900).
Diambil dengan web jalan di `localhost:3000` **tanpa API** (port 4000 mati), jadi yang terlihat adalah keadaan error/kosong/redirect:

| File | Yang terlihat |
| --- | --- |
| `home-*` | Hero tampil; bagian kategori/produk jadi skeleton/kosong tanpa pesan error |
| `products-*` | ErrorState "Something went wrong" dobel |
| `product-*` | "This item isn't available" + "Something went wrong. Please try again." |
| `cart-*` | EmptyState "Your bag is empty" |
| `saved-*` | EmptyState "Nothing saved yet" |
| `notfound-*` | Halaman 404 |
| `admin-*` | Tanpa sesi → diarahkan ke `/login?next=%2Fadmin` |

Belum bisa di-screenshot tanpa API + database: bug sesi admin (bagian 5), halaman Studio/Admin yang sudah login, dan loading yang terlalu cepat untuk ditangkap.
