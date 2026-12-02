# Audit tampilan Loading, Kosong, dan Error — kondisi SESUDAH perbaikan

Branch: `feature/viany-loading-empty-error` · dibuat dari `main` @ `0e3f899` · Desember 2026
Pasangan dari `docs/states-audit-before.md` (keadaan sebelum). Cakupan: `apps/web` saja. API, database, dan perhitungan uang tidak disentuh.

## 1. Komponen bersama

Semua ada di `apps/web/src/components/ui.tsx` (dulu `ui.jsx`), kecuali `errorDisplay.ts`.

### Skeleton (loading halaman)

Satu komponen `Skeleton` dengan empat bentuk. Warna dan kedipan sama dengan skeleton lama (`#E6E8EC`, `animate-pulse`); kedipan berhenti kalau pengguna memilih "kurangi gerakan". Pembaca layar mendengar "Loading…".

| Bentuk | Dipakai untuk | Pilihan |
| --- | --- | --- |
| `grid` | Kartu produk | `count`, `className` (kolom, mis. `lg:grid-cols-3`) |
| `list` | Baris daftar/tabel | `count`; kotak berbingkai seperti panel |
| `detail` | Halaman produk (gambar + judul, harga, tombol) | — |
| `list` + `plain` | Baris di dalam panel yang sudah punya bingkai | `plain` menghilangkan bingkai dan padding samping |

- `Async` punya pilihan `skeleton` (`"grid"`, `"list"`, `"detail"`, atau objek berisi `variant`, `count`, `plain`). Tanpa pilihan itu, `Async` tetap memakai spinner kecil.
- `LoadingBlock` (spinner) sekarang hanya untuk aksi kecil: "Saving…", "Uploading…", "Updating your bag…".
- `LoadingGrid` lama masih ada untuk halaman yang belum dipindah (lihat bagian 8).

### EmptyState (halaman/panel kosong)

Judul + satu kalimat singkat + tombol ajakan yang jelas.

- `cta`: tombol utama (link). Pilihan siap pakai di `EMPTY_CTA` dengan istilah resmi: **Shop All**, **Open Your Shop**, **Meet the Makers**, **My Shop Dashboard**, **Marketplace Admin**, dan **Go to Products** (ke `/studio/products`).
- `secondary`: tombol kedua bergaris tepi, tinggi sama dengan tombol utama (48px).
- `action`: kontrol tambahan, mis. tombol "Copy booth link". `children`: isi tambahan setelah tombol.
- `compact`: kotak kecil abu muda untuk di dalam panel dashboard (tampilan sama seperti sebelumnya).

### ErrorState dan `src/lib/errorDisplay.ts`

`errorDisplay.ts` (tanpa React, jadi mudah dites) memutuskan isi kartu error. `ErrorState` dan `FormAlert` hanya menampilkan hasilnya.

| Kondisi | Judul | Tombol |
| --- | --- | --- |
| 401 + kode `STAFF_REAUTH` | Your admin session has ended | **Sign in again** ke `/login?next=<halaman sekarang>` (tanpa Try again) |
| 403 | You don’t have access to this page | tidak ada |
| `NETWORK_ERROR` | You appear to be offline | Try again |
| 404 | judul halaman (mis. "This item isn’t available"), atau "We couldn’t find that" | Kembali: **Back to Marketplace Admin** di `/admin`, **Back to My Shop Dashboard** di `/studio`, selain itu **Browse the marketplace** |
| Lainnya (500, dst.) | Something went wrong | Try again |

Aturan tambahan:
- Judul khusus halaman ("This item isn’t available", "This shop isn’t available", "Sign in to see this order") dipakai hanya untuk 404 dan 403. Server atau jaringan yang gagal, sesi admin habis, dan error umum memakai judul sendiri.
- Pesan cadangan klien ("Something went wrong. Please try again.") tidak diulang di bawah judul; diganti "We couldn’t load this right now. Please try again in a moment."
- Pesan sesi admin habis hanya ada di satu tempat (`STAFF_REAUTH_MESSAGE`): dipakai `ErrorState`, `FormAlert`, dan halaman Users (`adminUserChange.js`).

## 2. Tabel sebelum vs sesudah

### Toko pembeli

| Halaman | Loading | Kosong | Error |
| --- | --- | --- | --- |
| Home | Sebelum: `CardSkeletons` lokal. Sesudah: **sama** (belum dipindah). | Shop Local Makers: sebelum teks "No makers in … yet. Are you one?…"; sesudah **EmptyState compact** dengan nama negara bagian, Open Your Shop + Shop All | Sebelum: **tidak ada**, bagian kosong tanpa pesan. Sesudah: **satu kartu error + Try again** bila katalog gagal dimuat |
| Shop All | Skeleton grid sudah ada di kode (inline); sesudah memakai `Skeleton` bersama, tampilan sama | tidak diubah | Sebelum: judul dan isi sama-sama "Something went wrong". Sesudah: isi menjadi "We couldn’t load this right now…" |
| Produk | Sebelum: spinner. Sesudah: **Skeleton detail** | tidak diubah | Sebelum: "This item isn’t available" walau API mati. Sesudah: judul itu hanya untuk 404/403; API mati → "Something went wrong" + Try again |
| Toko (`/shop/…`) | Spinner `Async` (sama; belum dipindah ke Skeleton) | tidak diubah | Sama seperti Produk: "This shop isn’t available" hanya untuk 404/403 |
| Shop Local Makers | `LoadingGrid` (sama) | Sebelum: EmptyState dengan "Open the first shop here". Sesudah: **NoLocalMakers** — Open Your Shop + Shop All | tidak diubah |
| Bag | "Loading your bag…" (spinner, sama) | Sebelum: tombol Shop All dengan panah. Sesudah: **`EmptyBag`** + `cta` Shop All | tidak diubah |
| Checkout | spinner (sama) | Sebelum: teks sendiri. Sesudah: **`EmptyBag`** (sama dengan Bag) | tidak diubah |
| My Orders | Sebelum: `LoadingGrid`. Sesudah: **Skeleton list** | "No orders yet" + `cta` Shop All | tidak diubah |
| Saved, Messages | `LoadingGrid` (sama) | sama | sama |

### My Shop Dashboard (`/studio`)

| Halaman | Loading | Kosong | Error |
| --- | --- | --- | --- |
| Overview, Orders, Products, Payouts, Booth, Settings, Shipping, Reviews, Messages, Verification | Sebelum: spinner `Async`. Sesudah: **Skeleton list** | Overview dan Orders: "No orders yet" + kalimat untuk penjual ("Add more products or share Your Booth…") + **Go to Products** (Overview masih punya Copy booth link). Filter yang tidak cocok tetap "Try another filter." | `ErrorState` yang sama; 401/403/404 mengikuti tabel bagian 1 |

### Marketplace Admin (`/admin`)

| Halaman | Loading | Kosong | Error |
| --- | --- | --- | --- |
| Overview | Sebelum: spinner + teks "Loading…" di panel. Sesudah: **Skeleton list** + **list plain** di panel | tidak diubah | `ErrorState` per panel |
| Orders, Sellers, Listings, Audit, Users, Categories, Finance | Spinner → **Skeleton list** (Orders masih memakai label "Searching…" untuk pencarian) | **Sellers: "No sellers yet"** dan **Listings: "No listings yet"** (baru). Pesan filter tidak cocok tidak diubah | Sesi admin habis → kartu/pesan bagian 3, 403 → "You don’t have access…", 404 → Back to Marketplace Admin |
| Reports, Settings | teks "Loading…" polos → **Skeleton list plain** | tidak diubah | sama |
| Users | Skeleton list | tidak diubah | Pesan sesi habis sekarang sama dengan yang lain (satu versi) |

## 3. Bug sesi admin: penyebab, perbaikan, test

**Gejala:** admin yang diam sekitar 30 menit lalu membuka atau menyimpan sesuatu melihat "Something went wrong" + "Try again", tidak diarahkan ke login, dan Try again tidak membantu.

**Penyebab:** admin punya dua sesi, login biasa (`vb_refresh`) dan sesi staf (`vb_staff`, habis bila tidak dipakai 30 menit). Saat sesi staf habis, API menjawab `401 STAFF_REAUTH`. Klien menganggap itu login biasa yang habis, mencoba refresh, refresh berhasil (login biasa masih hidup), permintaan diulang dan tetap 401. Karena refresh berhasil, web tidak tahu admin perlu login lagi. Kartu error tidak mengenali kode itu, jadi jatuh ke judul umum. Detail lengkap ada di `states-audit-before.md` bagian 5.

**Perbaikan:**
1. `src/api/client.js`: 401 dengan kode `STAFF_REAUTH` **tidak** memicu refresh; errornya langsung diteruskan ke halaman. 401 biasa tetap di-refresh sekali seperti dulu.
2. `ErrorState`: judul "Your admin session has ended", pesan "Sign in again with your Authenticator code to continue.", tombol **Sign in again** ke halaman login yang sudah ada (`/login?next=…`, yang meminta kode Authenticator untuk akun staf). Tidak ada alur login baru. Tidak ada Try again.
3. `FormAlert` (dialog seperti Sellers) menampilkan pesan dan tombol yang sama; halaman Users memakai teks dan alamat login yang sama dari `errorDisplay.ts`.
4. 403 menampilkan "You don’t have access to this page".

**Test** (`apps/web/tests/unit/error-state.test.mjs`):
- klien tidak memanggil refresh saat `STAFF_REAUTH`; 401 biasa tetap refresh lalu ulang;
- `STAFF_REAUTH`: judul, pesan, tombol Sign in again, tanpa Try again; alamat `?next=` benar;
- 403: judul benar, tanpa Try again;
- error lain tetap "Something went wrong" + Try again;
- Users, `FormAlert`, dan `ErrorState` memakai satu pesan;
- "Something went wrong" tidak diulang di isi; judul khusus halaman hanya untuk 404/403 (termasuk "Sign in to see this order" di halaman order); tombol 404 kembali ke dashboard yang benar; Home punya kartu error.

Test lain yang ditambahkan: `skeleton-pages.test.mjs` (bentuk skeleton tiap halaman, tidak ada `Async` tanpa skeleton di `seller/` dan `admin/`) dan `empty-states.test.mjs` (istilah resmi, bag/checkout, order kosong, negara bagian kosong, Sellers/Listings).

## 4. Daftar commit

Semua atas nama `vianyyyberliana`; belum di-push.

| Commit | Isi |
| --- | --- |
| `b80148a` | Catatan audit "sebelum" + screenshot tanpa API |
| `151c5ff` | Perbaikan bug sesi admin (klien, ErrorState, FormAlert, 403, test) |
| `6929fee` | `Skeleton` + `EmptyState` bersama; 4 perbaikan error dari audit |
| `c182c6b` | 4a: Skeleton di Shop All dan halaman produk; `Async` punya pilihan `skeleton` |
| `199edd5` | 4b: Skeleton list di My Orders |
| `1a49be0` | 4c: Skeleton di My Shop Dashboard dan Marketplace Admin |
| `75165ce` | Screenshot loading Langkah 4 |
| `558dd36` | 5a: Bag dan checkout kosong (`EmptyBag`) |
| `3771553` | 5b: Order kosong untuk penjual |
| `0bc60d1` | 5c: Belum ada toko di negara bagian |
| `ed7eab1` | Pesan kosong Admin Sellers dan Listings |
| `0026969` | Screenshot sebelum/sesudah Langkah 5 |
| `6ac88f5` | Tombol secondary EmptyState sama tinggi dengan tombol utama |
| (commit ini) | `docs/states-audit-after.md` |

## 5. Keputusan yang diambil

- **Tombol Try again disembunyikan untuk 403.** Mencoba lagi tidak akan memberi akses. Ini di luar permintaan awal dan mudah dikembalikan (satu baris di `errorDisplay.ts`).
- **File `.jsx` diubah ke `.tsx`** sesuai aturan repo karena disentuh: `components/ui.jsx` → `ui.tsx`, `views/Account.jsx` → `Account.tsx`, `admin/AdminPages.jsx` → `AdminPages.tsx`. File `ui.d.ts` dan `Account.d.ts` dihapus.
- **Formulir pakai Skeleton list.** Halaman berbentuk formulir di dashboard (Booth, Settings, Shipping, Verification, form produk) memakai skeleton list karena belum ada bentuk khusus formulir.
- **Tombol "View booth" di kotak kosong Overview dihapus**; tombolnya sudah ada di bagian atas halaman, dan kotak kosong sekarang punya satu tombol utama (Go to Products) plus Copy booth link.
- **Tombol Shop All di Bag tidak lagi punya panah**, karena semua tombol ajakan memakai pola `cta` yang sama.
- **Kotak kosong Admin Sellers/Listings tanpa tombol**; tidak ada langkah yang bisa dilakukan admin di situ. Hanya muncul bila datanya kosong total, bukan karena filter.
- **Home tetap memakai `CardSkeletons` lokalnya**; pemindahan ke `Skeleton` bersama tidak diminta.
- **Koreksi untuk audit "sebelum":** Shop All sebenarnya sudah punya skeleton inline saat muat pertama (bukan "tanpa skeleton"). Yang berubah hanya dipindah ke komponen bersama.

## 6. Test kontrak yang batal di lingkungan kerja

`pnpm test` terakhir: **122 test, 116 lulus, 0 gagal, 6 dibatalkan**.

Enam yang dibatalkan adalah kelompok "test fixture ↔ backend response shapes (contract)": auth, catalog, seller, buyer orders, admin, dan envelope error. Penyebabnya: `listen EAFNOSUPPORT: address family not supported ::1:4310`. Lingkungan kerja ini tidak mendukung alamat IPv6 loopback (`::1`) yang dipakai untuk menyalakan server tiruan. Keenamnya juga batal pada kode asli `main` tanpa perubahan ini (dicoba dengan menyimpan sementara perubahan), jadi bukan akibat pekerjaan ini. **Jalankan ulang di komputer yang mendukung IPv6** sebelum merge. `typecheck` lulus.

## 7. Daftar cek ulang setelah API dan database jalan

Semua tampilan di screenshot memakai jawaban API tiruan di browser. Hal berikut belum dicoba dengan API dan database sungguhan:

1. **Bug sesi admin asli.** Masuk sebagai admin, biarkan >30 menit (atau hapus cookie `vb_staff`), lalu buka halaman admin dan simpan sesuatu. Harus muncul kartu "Your admin session has ended", Network tab tidak memanggil `/api/auth/refresh` untuk permintaan itu, dan tidak ada Try again.
2. **Alur Sign in again sampai selesai.** Klik tombolnya → halaman login tampil (walau login biasa masih hidup) → isi email dan password → kode Authenticator diminta → sesi staf baru dibuat → kembali ke halaman semula lewat `?next=`. Ini yang paling perlu dipastikan; saya baru memeriksa bahwa alamat login benar dan formulir login tidak mengalihkan pengguna yang sudah masuk.
3. **Dialog Sellers.** Saat sesi staf habis, aksi di dialog (mis. menyetujui seller) menampilkan pesan dan tombol Sign in again di dalam dialog (screenshot belum ada, hanya dites lewat kode).
4. **Halaman Users.** Perubahan role/status saat sesi habis menampilkan pesan yang sama dan tombol ke `/login?next=%2Fadmin%2Fusers`.
5. **403 asli.** Akun seller membuka `/admin`, atau staf tanpa izin membuka Finance: "You don’t have access to this page" tanpa Try again.
6. **My Shop Dashboard dan Marketplace Admin dengan data asli.** Skeleton list tampil lalu diganti isi tanpa lompatan tata letak yang mengganggu; tabel panjang, daftar kosong (seller baru tanpa order, admin tanpa seller/listing), dan filter yang tidak cocok.
7. **Loading yang cepat.** Skeleton tidak berkedip aneh bila API menjawab sangat cepat (Shop All dan halaman produk).
8. **Kurangi gerakan.** Nyalakan "reduce motion" di sistem operasi; kedipan skeleton harus berhenti.
9. **Dua error di Home.** Matikan API: Home menampilkan satu kartu error; tekan Try again setelah API hidup dan isi Home muncul.

## 8. Yang belum dikerjakan

- `Home`, `Shop` (Meet the Makers, Shop Local Makers), `Saved`, dan `Messages` masih memakai `CardSkeletons` atau `LoadingGrid` lokal, bukan `Skeleton` bersama.
- Halaman toko pembeli (`/shop/…`, `ShopPage` di `src/views/Shop.tsx`) adalah satu-satunya `Async` tanpa `skeleton`, jadi masih memakai spinner saat memuat.

## 9. Screenshot

Semua di `docs/screenshots/`, nama berkas `<halaman>-<hp|tablet|desktop>.png` (HP 390×844, tablet 820×1180, desktop 1440×900).

| Folder | Isi |
| --- | --- |
| `states-before/` (21) | Keadaan awal tanpa API: Home, Shop All, produk, Bag, Saved, 404, Admin (diarahkan ke login) |
| `states-after/` (9) | Kartu error baru: sesi admin habis, 403, error umum |
| `states-step3/before/`, `states-step3/after/` (27) | Home, Shop All, produk, 404 di Admin; sesudah juga contoh Skeleton dan EmptyState |
| `states-step4/` (18) | Skeleton saat memuat: Shop All, produk, My Orders, Orders seller, Admin Overview, Admin Users |
| `states-step5/before/`, `states-step5/after/` (54) | Bag, checkout, My Orders, Overview dan Orders seller, Home (Shop Local Makers), Shop Local Makers, Admin Sellers dan Listings kosong |

Folder `states-step5/after/` memuat tombol secondary yang sudah sama tinggi.
