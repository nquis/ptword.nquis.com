# Passaporte dos Verbos — Ekran Tasarımı (`ptword.nquis.com`)

PDF'teki **Azulejo çinili pasaport parşömeni** tasarım dilinin mobil odaklı, dikey kart formatına uyarlanmış ekran tasarımı aşağıdadır. Onayınızın ardından projeyi `D:\OffLine_Projects\ptword.nquis.com` klasöründe inşa edeceğim.

![Passaporte dos Verbos Mobil Ekran Tasarımı](/assets/img/ptword_screen_design_mockup.png)

---

## 1. Görsel Tasarım ve Kart Yapısı
- **Dikey Pasaport Kartı:** PDF'teki Azulejo köşe çinileri, `VISA` damgası, pusula gülü, çift çerçeveli eskitilmiş parşömen dokusu ve renk paleti (`#1E3852` lacivert, `#44918B` deniz yeşili, `#C25E3A` terakota, `#D49B35` altın) mobil dikey orana özel yeniden kurgulandı.
- **Her Kartta Tek Fiil:**
  - Üstte küçük bölüm etiketi (örn. *Chapter 1 • Identity & State*)
  - **Portekizce mastar** (`Bitter` Bold, siyah)
  - **Türkçe karşılık** (`Bitter` Bold, deniz yeşili `#44918B`)
  - **İngilizce karşılık** (`Bitter` Bold, lacivert `#1E3852`)
  - Parşömene `mix-blend-mode: multiply` ile bütünleşen **özel suluboya illüstrasyon**
  - Kart alt kenarında opsiyonel **🔊 Dinle (PT)** telaffuz butonu (tarayıcının Avrupa Portekizcesi `pt-PT` ses sentezi ile)
- **Kart Yığını (Deck Stack):** Aktif kartın arkasında sıradaki 2 kart derinlik hissiyle görünür; aktif kart kaydırıldığında arkadaki kart yumuşakça öne büyür.

## 2. Etkileşim ve Kaydırma Kuralları
| Aksiyon | Davranış | Görsel Geri Bildirim |
| :--- | :--- | :--- |
| **Sağa Kaydır** veya **`✓ Öğrendim!`** butonu | Fiil **öğrenildi** olarak işaretlenir, **Cookie**'ye yazılır ve bir daha gösterilmez. | Kart sağa eğilir, üzerinde yeşil **`ÖĞRENDİM ✓`** vize damgası belirir ve sağdan çıkar. |
| **Sola Kaydır** veya **`↺ Daha değil!`** butonu | Fiil öğrenilmedi sayılır ve **destenin ilerleyen sıralarına** (örn. 4–8 kart sonraya) tekrar eklenir. | Kart sola eğilir, üzerinde terakota **`DAHA DEĞİL!`** damgası belirir ve soldan çıkar. |
| **Klavye (Masaüstü desteği)** | `←` sol ok = *Daha değil!*, `→` sağ ok = *Öğrendim!* | Mobilde parmakla kaydırma, masaüstünde fareyle sürükleme + ok tuşları tam destekli. |

## 3. Cookie Tabanlı Öğrenme Durumu
- **Cookie adı:** `ptword_learned` (`path=/`, `max-age=31536000` — 1 yıl kalıcı, `SameSite=Lax`).
- **Kompakt kodlama:** 240 fiilin öğrenme durumu sadece **40 karakterlik Base64 bitmask** olarak saklanır (30 bayt = 240 bit). Böylece 4 KB cookie sınırının %1'inden bile az yer kaplar, ışık hızında okunur/yazılır ve sıfır şişme yapar.
- **Tamamlanma Ekranı:** Seçili bölümdeki (veya tüm 240 fiildeki) son fiil de öğrenildiğinde *"Vizeniz Onaylandı! / Tüm fiilleri tamamladınız"* tebrik kartı ve istenirse sıfırlama seçeneği açılır.

## 4. Ek Özellikler (İsterseniz Özelleştirebiliriz)
- **Bölümler & İlerleme Paneli:** 12 tematik bölüm arasında filtreleme (veya *Tüm 240 Fiil Karışık*), toplam/bölüm bazlı ilerleme çubuğu ve *"İlerlemeyi Sıfırla (Cookie'yi Temizle)"* butonu.
- **Saf, Hızlı Statik Web Projesi (`D:\OffLine_Projects\ptword.nquis.com`):** Harici sunucu/veritabanı gerektirmeden doğrudan hosting'e (`ptword.nquis.com`) yüklenebilecek, tüm 240 optimize edilmiş WebP/JPG görseli, yerel `Bitter` / `Lora` fontları ve PWA mobil meta etiketleriyle (`viewport-fit=cover`, ana ekrana eklenebilir) sıfır bağımlılıklı modern HTML/CSS/JS yapısı.

---

### Onayınız Öncesi Kısa Sorular
1. Tasarım, renkler, kart düzeni ve buton yerleşimi istediğiniz gibi mi? Değiştirmemi istediğiniz bir yer var mı?
2. Kartların üzerinde opsiyonel **🔊 Dinle (PT)** sesli okuma butonu ve üstte **Bölümler ▾** filtresi kalsın mı, yoksa daha da sade mi olsun?
3. Kartların geliş sırası **karışık (shuffle)** mı olsun yoksa kitabın **bölüm sırasıyla (1→240)** mı başlasın? (İsterseniz panelde ikisi arası geçiş de koyabiliriz.)
