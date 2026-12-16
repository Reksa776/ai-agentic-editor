---
name: ref-butter-3d-adyacedaamandelis-baru
description: "Explainer vertikal 3D toon kawaii berdurasi sekitar 38 detik di set dapur pastel hijau sage dan kuning. Karakter koki chibi dan makanan berwajah lucu bereaksi sesuai narasi. Ada dua lane teks tetap: judul kapital di atas (sekitar 10%) dan caption 2–4 kata di bawah (sekitar 77%), font rounded super tebal dengan stroke hitam dan kata kunci kuning. Pergantian lebih banyak lewat gerak kamera daripada cut, sekitar 2,2 detik per perubahan. Penanda visualnya badge pil, centang/silang, segitiga peringatan, dan sparkle, dengan satu beat bertone merah sebagai klimaks masalah. Video ditutup dengan CTA bertumpuk dan confetti."
---

# Gaya Referensi · Butter_3D_AdyacedaAmandelis BARU

Dibuat otomatis 2026-12-12T05:04:10.113Z dari `reference/Butter_3D_AdyacedaAmandelis BARU.mp4` dengan sumber analisis **claude** (model `claude-opus-5-5`, 10 frame dibaca dalam 41.5s).

## 1. Fakta referensi

- File: `Butter_3D_AdyacedaAmandelis BARU.mp4` (38.37s)
- Orientasi: vertical
- Audio: ada (narasi/VO)
- Tempo: Cepat-sedang, edukatif ringan (~2,2 detik per perubahan) · ~5 perubahan visual/menit · beat ≈ 2.2s

## 2. Bahasa visual (dibaca dari frame, bukan metadata)

**Motion graphic:** 
- Judul besar 2 kata di 7–12% tinggi frame, kata kedua berwarna kuning. Masuk dengan pop-scale dan sedikit overshoot, lalu tetap di sana sampai topik berganti.
- Badge pil berwarna (kuning, hijau, atau merah muda) dengan teks label 1–2 kata dan outline gelap tebal. Posisinya menempel di dekat objek pada 20–45% tinggi frame, masuk dengan pop dan bounce.
- Ikon bulat centang hijau / silang merah sekitar 8% lebar frame, ditaruh di sisi kanan atau di atas objek. Muncul dengan scale-in untuk menandai benar atau salah.
- Segitiga peringatan oranye besar dengan tanda seru di 0–25% tinggi frame, masuk turun dari atas bersama asap tipis dan tone merah.
- Sparkle 4 titik putih di sekitar objek yang sedang disorot, berkedip singkat, ditambah confetti warna-warni yang jatuh di adegan penutup.
- Papan atau clipboard 3D berisi daftar dan checklist bertulisan tangan, berdiri di sisi kiri atau kanan meja (55–70% tinggi frame) sebagai prop informasi.

**Kartun:** 3D toon render bergaya chibi kawaii: bentuk bulat dan lembut, outline hitam tebal ala cel-shading, ambient occlusion lembut. Karakter utama koki kepala besar dengan topi putih mengembang, mata hitam bulat, dan blush pink. Benda makanan diberi wajah (mata titik, pipi merah, mulut kecil) dan ekspresi yang berubah sesuai beat: senyum, cemberut, atau mata X saat gagal. Set dapur memakai tile hijau sage, meja kuning hangat, dan kabinet putih, dengan cahaya jendela yang cerah.

**Transisi:** Kebanyakan berupa gerak kamera 3D yang kontinu: push-in ke objek maskot, pan dari meja ke kulkas atau oven, dan zoom close-up sampai objek mengisi 50–60% frame. Hard cut hanya dipakai untuk pindah lokasi (adegan tampak atas mangkuk, interior oven). Adegan peringatan diberi color grade merah-oranye secara penuh selama beat itu, lalu kembali ke palet hijau sage. Pergantian judul atas memakai pop-sca

**Tipografi:** Sans-serif rounded yang sangat tebal (setara Poppins/Nunito Black). Judul atas kapital, sekitar 6–7% tinggi frame. Caption bawah huruf kecil, sekitar 4,5% tinggi frame. Semua teks putih dengan stroke hitam tebal 6–8 px dan drop shadow gelap keras ke kanan-bawah. Kata kunci di setiap baris diwarnai kuning #ffd43b. Teks pada badge memakai warna gelap di atas pil berwarna. Prop memakai font tulisan t

**Palet:** #a8c9b2 · #ffd43b · #f3d98c · #ffffff · #2a2420

**Layout:** 
- Lane atas (7–13% tinggi frame) khusus judul topik 1–3 kata kapital, rata tengah, lebar maksimal 90%.
- Lane bawah (74–80% tinggi frame) khusus caption narasi 2–4 kata per tampilan, rata tengah, satu baris.
- Subjek utama (maskot atau karakter) diletakkan di zona 35–70% tinggi frame, tepat di antara kedua lane teks.
- Badge dan ikon diletakkan di zona 20–55%, menempel pada objek yang dirujuk, tidak pernah menutupi wajah maskot.
- Area 85–100% tinggi frame dibiarkan berisi latar (kabinet atau lantai) tanpa teks, untuk zona aman UI platform.
- Adegan CTA menumpuk judul 3 baris di 15–35%: label pil kecil putih di atas, lalu dua baris besar kuning dan putih.

**Narasi / VO:** Santai, ramah, dan mendidik seperti teman yang sedang berbagi tips dapur. Bahasa Indonesia sehari-hari yang kasual, struktur hook berupa pertanyaan → penjelasan → peringatan → kesimpulan → ajakan. Kalimat pendek, nada naik di bagian peringatan, hangat di penutup.

## 3. Pemetaan ke Remotion proyek ini

| Kebutuhan | Komponen | Batas |
| --- | --- | --- |
| Teks utama, callout, kinetic, highlight, steps, wipe, zoom, sticker, backdrop | `remotion/motion/MotionGraphic.tsx` via `add_motion_graphic` | preset hanya: title, hook, callout, kinetic, progress, highlight, steps, wipe, zoom, image, sticker |
| Karakter, prop, efek komik, popup | `remotion/motion/Cartoon.tsx` via `add_cartoon_animation` | karakter milo/luna/zap; pose idle/wave/point/run/jump/celebrate; ekspresi happy/excited/surprised/thinking/wink; efek none/comic-lines/burst/sparkle/impact |
| Caption & progress bar atas | `remotion/TimelineComposition.tsx` (`Caption`, `TopProgress`) | caption otomatis 3–5 kata, tidak perlu overlay teks di area itu |

Lane vertikal 1080x1920 yang dipakai `lib/overlays.ts`:

| Layer | Lane |
| --- | --- |
| progress | y 7 |
| headline (title/hook) | y 18–32 |
| steps (poin 1/2/3) | y 46 |
| emphasis (highlight/kinetic/callout) | y 52–68 |
| kartun | x 68–80, y 46–58, scale 0.5–0.7 |
| caption (milik komposisi) | y 76–96 |

Buka layer baru tiap **2.2s**, maksimal **3 layer** aktif bersamaan, dan tidak ada dua elemen di lane yang sama pada frame yang sama.

## 4. Aturan anti-monoton

- Ganti jarak kamera setiap beat: wide set → close-up objek → tampak atas → interior alat, dan jangan pakai framing yang sama dua kali berturut-turut.
- Selang-seling posisi maskot (tengah, kiri bawah, kanan bawah, kecil di sudut) dan ganti ekspresi wajahnya sesuai isi kalimat.
- Pakai device penanda tidak lebih dari satu kali berturut-turut: badge pil, lalu centang/silang, lalu segitiga peringatan, lalu checklist, lalu confetti.
- Sisipkan satu beat color grade kontras (merah-oranye untuk peringatan, pink atau putih polos untuk istilah) di tengah video untuk memecah dominasi hijau sage.
- Variasikan panjang judul atas (1 kata, 2 kata, dengan elipsis atau tanda seru), dan sesekali hilangkan judul supaya caption bawah yang bekerja sendiri.

## 5. Checklist QA

- [ ] Setiap beat punya satu perubahan visual; tidak ada rentang > 2× beat tanpa gerakan.
- [ ] Preset berganti antar beat, tidak ada preset yang sama dua kali berturut-turut.
- [ ] Tidak ada teks di bawah y 72 selain caption, dan tidak ada elemen di lane yang sama yang bertumpuk.
- [ ] Jumlah layer aktif ≤ 3 pada setiap frame.
- [ ] Semua copy berasal dari brief/voice-over, nol kata dari video referensi.
- [ ] Opsi 1 dan Opsi 2 sama-sama mengikuti ritme referensi, hanya beda intensitas.

## 6. Cara memakai

1. Panel **Referensi → Analisis & Buat Skill** (atau `POST /api/projects/:id/reference/skill`) menghasilkan skill ini dan mengaktifkannya otomatis.
2. Skill tersimpan di `<PROJECTS_ROOT>/skills.json` dan file ini di `.claude/skills/ref-butter-3d-adyacedaamandelis-baru/SKILL.md` (Claude Code membacanya sebagai skill lokal).
3. Generate Opsi 1/Opsi 2 — aturan di atas masuk ke prompt AI Director dan ke kompilasi overlay lokal.

## 7. Batasan

- Analisis berbasis frame diam: motion halus, easing dan audio hanya bisa disimpulkan dari metadata dan urutan frame.
- 9 frame + 1 contact sheet yang dibaca; detail mikro (mis. berat stroke font) bersifat perkiraan.

## 8. Frame yang dianalisis

- `reference/frames/frame-01.jpg` (awal)
- `reference/frames/frame-02.jpg`
- `reference/frames/frame-03.jpg`
- `reference/frames/frame-04.jpg`
- `reference/frames/frame-05.jpg`
- `reference/frames/frame-06.jpg`
- `reference/frames/frame-07.jpg`
- `reference/frames/frame-08.jpg`
- `reference/frames/frame-09.jpg`
