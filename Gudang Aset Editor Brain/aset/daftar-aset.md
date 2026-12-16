# Daftar Aset (Gudang Aset Editor Brain)

Total **4,367 aset** (ikon dihitung sekali walaupun ada 3 format).

| Folder | Isi | Jumlah | Daftar lengkap (nama + kata kunci) |
|---|---|---|---|
| `efek-suara/` | whoosh, swipe, riser, downlifter, pop, bubble, klik, tap, ding, notif, sukses, gagal, impact, sub drop, kamera, ketik, glitch, laser, tik-tok jam, detak jantung, kaching, rewind, transisi whoosh + hit (.wav) | 173 | `efek-suara/_daftar.json` |
| `overlay/` | film grain (6), light leak (10), debu + goresan (3) (.mp4), vignette (4) + bingkai (11) (.png transparan) | 34 | `overlay/_daftar.json` |
| `transisi/` | panel geser 5 warna x 4 arah, lingkaran buka/tutup, tirai (green screen .mp4), flash putih | 38 | `transisi/_daftar.json` |
| `stiker-3d/` | emoji 3D (.png transparan): aktivitas 86, benda 260, bendera 8, hewan-alam 152, makanan-minuman 136, orang-tubuh 343, simbol 223, tempat-perjalanan 218, wajah-emosi 169 | 1595 | `stiker-3d/_daftar.json` |
| `ikon/` | ikon garis: `svg/` (bisa diganti warna), `png-putih/`, `png-hitam/` (512 px) | 2436 | `ikon/_daftar.json` |
| `elemen/` | bubble 5, coretan 14, label 13, name-tag 4, nomor 10, tombol 13 (.png transparan) | 59 | `elemen/_daftar.json` |
| `font/` | anton, archivo, archivoblack, bebasneue, bricolagegrotesque, bungee, caveat, dmsans, dmserifdisplay, fraunces, instrumentserif, inter, kalam, lexend, lobster, lora, manrope, montserrat, nunito, oswald, outfit, pacifico, playfairdisplay, plusjakartasans, poppins, righteous, rubik, shrikhand, sora, spacegrotesk, syne, unbounded | 32 keluarga | (nama folder) |

## Buat Claude: cara nyari aset

- Jangan baca semua daftar. Cari pakai kata kunci di file `_daftar.json` folder yang cocok, contoh: `grep -i "fire" aset/stiker-3d/_daftar.json`, `grep -i "whoosh" aset/efek-suara/_daftar.json`
- Kata kunci stiker + ikon bahasa Inggris (dari pembuatnya), efek suara + overlay + elemen bahasa Indonesia. Terjemahin dulu omongan pembeli kalau perlu
- Tiap entri overlay / transisi ada isian `cara` (blend mode / chroma key) buat dipakai mesin atau pas ngedit manual
- Elemen di `bubble/` + `name-tag/` sengaja kosong: teksnya ditulis di atasnya

## Cara pakai manual (CapCut / Premiere)

- **Efek suara:** seret file .wav ke timeline
- **Film grain:** taro di atas video, blend **Overlay** / Soft Light, loop
- **Light leak, debu, flash putih:** taro di atas video, blend **Screen**
- **Transisi:** taro di atas potongan video, efek **Chroma Key** ke warna hijau
- **Vignette, bingkai, stiker, ikon, elemen:** PNG transparan, langsung taro di atas video
