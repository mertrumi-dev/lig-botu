# Benzer lig sistemleri araştırması ve geliştirme önerileri (2026-09-20)

Kaynak: 5 paralel web araştırması (Haxball/Mamoball toplulukları, Discord lig botları, lig platformları, kural kitapları, bot otomasyonu) + sentez.
Amaç: çekirdek akışlar (kayıt → takım → günlük lig → saat ayarlama → kaptan sonuç bildirimi → yetkili onayı → krallık) değişmeden eksikleri ve eklenebilecekleri bulmak.
Karar: her madde kullanıcı onayıyla ayrı görev olarak ele alınır; onaylanmayan madde uygulanmaz.

## Öneriler (öncelik sırasıyla)

### 1. Kesin saatten sonra 'Rakip Gelmedi' akışı (no-show protokolü)

- **Alan:** saat / adalet · **İş:** orta · **Temellere sadakat:** Çekirdeği değiştirmez: mevcut hükmen 3-0, forfeit durumu ve yetkili onayı aynen kullanılır; yalnızca 'saat kilitlendi → maç' arasına kanıtlı bir hükmen yolu eklenir.
- **Bugün:** Saat kilitlendikten sonra rakip odaya gelmezse botta hiçbir yol yok; hükmen yalnızca cevapsız teklifte (otomatik) ya da kaptanın kendi 'Hükmen Ver' butonuyla veriliyor. Kanıt, bekleme süresi ve karşı tarafın itiraz hakkı tanımsız; 'geldik, rakip yoktu' tartışmaları yetkiliye sözlü geliyor.
- **Öneri:** Kural: kararlaştırılan saatte 4 oyuncusu hazır olmayan takım için 15 dk beklenir; 15 dk sonra hazır olan taraf hükmen talep edebilir. Akış: (1) maç saati + 15 dk'da maç kartında 'Rakip Gelmedi' butonu aktifleşir (yalnız iki kaptan); (2) basınca rakip kaptanlar otomatik etiketlenir + DM, 10 dk cevap penceresi; (3) talep eden kaptan oda ekran görüntüsü (oyuncu listesi + saat görünür) yüklemek zorunda; (4) rakip kaptana 'Geldik / İtiraz' butonu; (5) yetkili onay kanalına kart düşer, 'Hükmen Onayla / Reddet'; onaylanınca 3-0 forfeit yazılır, rakibin devre hükmen hakkı düşmez (kaptan tarafından verilen hükmenden ayrı sayılır, `resolveForfeit` usedBy=null). 3 kişiyle çıkmak = hükmen; 3v4 oynamayı kabul etmek rakip kaptanın butonla kayıt altına aldığı tercih.
- **Kimler böyle yapıyor:** FM Haxball S39 (20 dk), RoHaxball/League 1/FRH/HBSL (15 dk), RSI (20 dk + oda kaydı + ss), MLE 6.7 (ping → 10 dk → 15 dk), Pro11 6.2, CROSSFIRE bölüm 8, Liga Proclub Malaysia ('CLAIM FREE WIN' + kadro ss), Battlefy/ESEA (10 dk ready sayacı), CEA, GGCORP, Pas Liga

### 2. Sonuca resmi itiraz: 'İtiraz Et' butonu, itiraz thread'i, 'itirazlı' durumu

- **Alan:** sonuç / adalet · **İş:** orta · **Temellere sadakat:** Çekirdeği değiştirmez: onay geri alma / skor düzelt zaten var, itiraz bunları tetikleyen kayıtlı bir giriş kapısı olur.
- **Bugün:** Yalnızca yetkilinin 'Onayı Geri Al'ı var; kaptanın açabileceği kayıtlı itiraz akışı yok. İtirazlar onay kanalında serbest tartışma olarak kalıyor, kim ne kanıtla ne iddia etti izlenemiyor, karar loglanmıyor.
- **Öneri:** Kural: itiraz, sonucun yayınlanmasından bir sonraki 02:00'ye kadar (1 hafta = 1 gün olduğu için) yalnızca C1/C2 tarafından, kanıt ekiyle açılabilir; süre geçince maç kesinleşir. Akış: (1) sonuç kanalı mesajında 'İtiraz Et' butonu (süreli); (2) form: itiraz türü (skor yanlış / yanlış oyuncu-istatistik / kayıtsız-cezalı oyuncu / kopma-tekrar / davranış), dakika/olay, açıklama, zorunlu ss/video; (3) bot yetkili kanalında 'İtiraz #N · A vs B' thread'i açar, iki kaptan + yetkili eklenir, maç `disputed` bayrağı alır ve puan tablosu görselinde dipnot 'İtirazlı maç: A–B'; (4) yetkili kartı: 'İtirazı Reddet / Skoru Düzelt / Hükmen Ver / Ceza Ver' — karar gerekçesiyle denetim kanalına ve kaptanlara DM; (5) 24 saatten uzun bekleyen itirazda yetkili rolü otomatik etiketlenir. Kanıt tanımı kural kartına yazılır (bot içi mesajlar geçerli, DM'deki anlaşma geçersiz).
- **Kimler böyle yapıyor:** FRH (24 saat, replay+dakika+ss), CROSSFIRE S4 (1 gün, ticket, kademeli admin, arşiv), Toornament (dispute → unvalidated → admin kesin raporu), Battlefy Match Dashboard (assign/resolve, neden seçimi), Tourney Bot (#dispute-<id>), PitBot (48 saat DM itiraz), Pas Liga/Prime (48 saat), Malaysia (aynı hafta)

### 3. Rakip kaptan skor teyidi ('Skoru Onayla / İtiraz Et') → yetkili tek tık

- **Alan:** sonuç / otomasyon · **İş:** orta · **Temellere sadakat:** Çekirdeği değiştirmez: yetkili onayı temel olarak kalır; otomatik onay yalnızca yetkilinin açtığı isteğe bağlı bir ayar.
- **Bugün:** Skoru tek kaptan bildiriyor, rakip kaptan yalnızca kendi oyuncu istatistiklerini giriyor; skoru açıkça kabul ettiği bir adım yok. Her maç yetkili incelemesi bekliyor, uyuşmazlık onay anında değil sonradan çıkıyor.
- **Öneri:** Akış: bildirim geldiğinde rakip C1/C2'ye 'Skoru Onayla / Yanlış' butonu (istatistik giriş ekranıyla aynı mesajda). İki kaptan aynı skoru teyit ettiyse yetkili kartı yeşil 'iki kaptan onaylı' rozeti alır ve tek tıkla onaylanır; 'Yanlış' derse maç anında 'uyuşmazlık' olur, rakip kendi skorunu girer, iki rapor yan yana yetkiliye düşer. Ayar (varsayılan kapalı): 'iki kaptan onaylı + 2 saat itiraz yok → otomatik onay'. Sonuç kanalına istatistik yine iki kaptanın girişinden sonra düşer.
- **Kimler böyle yapıyor:** MLE 6.3 ('submit and ratify'), Liga Proclub Malaysia (rakip teyidi zorunlu), Battlefy Score Confirmation (sayaç, süre dolunca otomatik onay, 'yanlış' → otomatik itiraz), discord-inhouse-league / Emcee (iki taraf rapor girmeden kayıt yok), Scoreboards.dev (gecikmeli otomatik onay), FM Haxball (replay yoksa iki kaptan onayı geçerli)

### 4. Ceza defteri: takım ceza puanı, oyuncu men cezası, puan düzeltme ve cezalı listesi

- **Alan:** disiplin · **İş:** büyük · **Temellere sadakat:** Çekirdeği değiştirmez: puan hesabı aynı, üstüne 'düzeltme' katmanı eklenir; men durumu istatistik formuna filtre olarak biner.
- **Bugün:** Tek yaptırım hükmen 3-0. Geç bildirim, eksik ss, hakaret, kayıtsız/cezalı oyuncu oynatma, ırkçılık gibi ihlallerin kaydı, kademesi ve tablodaki karşılığı yok; oyuncu bazlı 'men' durumu yok, cezalı oyuncu istatistik formunda seçilebiliyor.
- **Öneri:** Tablolar: `team_penalties(team, points, reason, evidence, by, at)` ve `player_suspensions(player, matches, remaining, reason, from, to)`. Yetkili panelinde 'Ceza Ver' → hedef (takım/oyuncu), tür (ihtar / ceza puanı / lig puanı silme / maç men / sezon yasağı), sebep zorunlu, kanıt isteğe bağlı → denetim kanalına kart + ilgili kaptanlara DM → 48 saat 'İtiraz' butonu (öneri 2'deki akış). Eşikler (ayarlanabilir): takım her 10 ceza puanı = -1 lig puanı; kırmızı kart/hakaret = 1 maç men; ırkçılık = sezon yasağı; men cezası olan oyuncu istatistik formunda seçilemez, oynatıldığı kanıtlanırsa 3-0 + ceza uzar. Puan tablosu görselinde 'Ceza' sütunu ve dipnot 'Takım X: -1 (gerekçe)'. 'Cezalılar' kanalında bot tarafından güncellenen sabit liste (PFDK); maç bitince kalan sayı otomatik düşer, sıfırlanınca oyuncu açılır. Sezon sonunda ceza puanları sıfırlanır; yasaklı #ID listesi kayıt formunda otomatik red.
- **Kimler böyle yapıyor:** Pro11 k.9 (ceza puanı tablosu, 10 puan = -1 lig puanı), PitBot (steward ceza → DM → 48 saat itiraz → tabloya yansır), LeagueRepublic (suspension alanları, table adjustments), haxligim.tr.gg PFDK sayfası, FRH/RSI/Copa Sudamericana (sarı-kırmızı), Liga Proclub Malaysia (cezalı oyuncu → 3-0), MLE 9.3, CROSSFIRE/VPG/FM (ırkçılık → sezon/kalıcı ban), start.gg (puan düzeltmeleri herkese açık ve gerekçeli), League Utils (fairplay/ban listesi)

### 5. Bildirilmeyen maç: 0-0 yerine puansız 0-0 (veya çift hükmen) + bildirmeme sayacı

- **Alan:** sonuç / adalet · **İş:** küçük · **Temellere sadakat:** Dokunur: 02:00 kapanış kuralı ve 0-0 skoru aynen kalır, yalnızca verilen puan ve maçın etiketi değişir (kullanıcı kararı).
- **Bugün:** 02:00'de bildirilmeyen maç 0-0 `played` yazılıyor ve büyük ihtimalle iki takıma 1'er puan veriyor; bu, zayıf takımın (ya da her ikisinin) bildirmemeyi tercih etmesine yol açar. Ayrıca bu maçlar normal 0-0'dan ayırt edilemiyor.
- **Öneri:** Kural: 02:00'de bildirilmemiş maç 'Sonuç bildirilmedi' durumu alır: skor 0-0, iki takıma 0 puan (alternatif: çift hükmen 0-3/0-3, 0 puan). Kod: `matches.status`'a `unreported` (veya `result_kind` sütunu: normal/forfeit/double_forfeit/unreported/void) eklenir; standings hesabı buna göre puan vermez; sonuç kanalı mesajında 'Bildirilmedi' notu zaten var, tabloda 'B' sütunu. Takım başına 'bildirmeme sayacı': 2. seferde kaptanlara uyarı DM, 3. seferde yetkiliye 'takımı kapat?' kartı (öneri 13). Bildirim yapıldığında (geç, ertesi gün) yetkili 'geç onay' ile puanı geri açabilir — mevcut geç onay/krallık yeniden hesaplama korunur.
- **Kimler böyle yapıyor:** Liga Proclub Malaysia ('DRAW 0-0 with 0 point', 4 birikim → ihraç), FM Haxball S37/S39 (bildirmeyen -1 wildcard, 3-4 maç günü sonra çift defloss), RoHaxball (ikisi de bildirmezse çift defloss), RSI (24 saatte rapor yoksa istatistik sayılmaz), ESEA/Crossfire (çift hükmen), LeagueRepublic (maç durum alanı: Void/Walkover/Abandoned)

### 6. Eşitlik bozma zinciri: ikili averaj ekle, alfabetik son kırılımı kaldır

- **Alan:** fikstür / puan tablosu · **İş:** küçük · **Temellere sadakat:** Çekirdeği değiştirmez: 3-1-0 puan sistemi ve tablo görseli aynı; yalnızca sort fonksiyonu ve bir dipnot.
- **Bugün:** Sıralama puan → averaj → atılan gol → takım adı (alfabetik). Çift devrede iki takım arasında 2 maç olmasına rağmen ikili sonuç kullanılmıyor; son kırılımın isim sırası olması şampiyonluk/küme kararında adaletsiz. Kural dipnot olarak görselde yok.
- **Öneri:** Zincir (tek konfigürasyon listesi, `standings.ts`): puan → ikili mini tablo (eşit puanlı küme içinde puan, averaj, atılan gol; FIFA tarzı tek uygulama) → genel averaj → atılan gol → en az hükmen (forfeit sayısı) → en az ceza puanı → yetkili kararı/kura (bot 'kura çek' butonu, sonuç denetim kanalına). Puan tablosu görselinin altına tek satır dipnot: 'Sıralama: P > İkili > Av > AG > Hükmen'. Eşitliği ikili kırılan takımların yanına küçük 'ikili' işareti. Not: h2h'nin averajdan önce mi sonra mı geleceği kullanıcı kararı (openQuestion).
- **Kimler böyle yapıyor:** FM Haxball S39 (H2H > averaj > atılan gol) ve S29 (averaj > atılan > H2H), RSC 4.7.3.8 (ikili → ortak rakipler → averaj → kura), Toornament tiebreakers (forfeit sayısı dahil), Tournify (3+ takımda mini lig, UEFA/FIFA modu), ESEA (Buchholz → ikili → … → yazı-tura), Challonge, GCS

### 7. Hatırlatma zinciri: 19:00 son çağrı, maçtan 30 dk önce, 00:30 sonuç uyarısı (+ Discord zaman damgası)

- **Alan:** iletişim / otomasyon · **İş:** orta · **Temellere sadakat:** Çekirdeği değiştirmez: 3 teklif, 20:00 ve 02:00 kuralları aynen kalır; yalnızca öncesine uyarı eklenir.
- **Bugün:** 20:00 teklif süresi ve 02:00 kapanışı sessiz işliyor: cevap vermeyen kaptan doğrudan hükmene, bildirmeyen takım doğrudan 0-0'a düşüyor. Maç saatinden önce kimseye bildirim gitmiyor; DM kapalı kullanıcıya yedek bildirim yok; saatler düz metin, geri sayım yok.
- **Öneri:** Zamanlayıcı (mevcut 1 dk'lık scheduler döngüsüne eklenir): (a) 19:00 — cevapsız teklifi olan kaptanları saat kanalında tek mesajda etiketle + DM: 'Cevap vermezseniz 20:00'de hükmen'; (b) kesinleşen saatten 30 dk önce — günün maçları kanalında iki takım rolünü etiketleyen mesaj + 4 kaptana DM, isteğe bağlı 'Hazırız ✅' butonu (öneri 1 ile bağlanır: iki taraf da basmazsa yetkiliye not); (c) 00:30 — sonucu bildirilmemiş maçların kaptanlarına DM + kanal etiketi: '01:59'a kadar girilmezse 0-0'; (d) 20:00'de o günün TÜM maçlarının saat sırasına göre tek özet mesajı, 02:00'de 'bildirilmeyen → 0-0' listesi. DM 50007 hatasında kanalda geçici etiketli yedek mesaj ve denetim kanalına 'DM gitmedi' notu. Tüm saat metinlerinin yanına `<t:unix:R>` ('2 saat sonra') eklenir, düz saat korunur. Gönderilen hatırlatmalar `reminders_sent(match_id, kind)` ile tekrarlanmaz.
- **Kimler böyle yapıyor:** Raid-Helper (15 dk önce ping + x saat önce DM), NeatQueue timer afk (bitişe 5 dk kala DM + 'I'm Here'), Emcee (tur sayacı bitince etiket), PitBot check-in anketi, Racey/Grid Finder RSVP, discord.js issue #4112 (DM fallback), Discord Reference (<t:R>, tr locale), Galatasaray Sözlük tartışması (ana sorun: maçların denk getirilememesi)

### 8. Maç başına özel thread: teklif, oda kodu, hazırız, no-show, kanıt ve itiraz tek yerde

- **Alan:** iletişim / izlenebilirlik · **İş:** büyük · **Temellere sadakat:** Dokunur: saat teklifi/kabul/karşı teklif mantığı birebir kalır, yalnızca mesajların düştüğü yer (kanal → maç thread'i) değişir; tek kanal görünümü istenirse thread'ler o kanalın altında açılır.
- **Bugün:** Saat teklifleri tek kanala düşüyor; 10 maçlık haftada kanal kalabalıklaşıyor, bir maçın geçmişi (kim ne zaman ne teklif etti, hangi kanıt geldi) dağınık. Kanal dışı (DM) anlaşmalar itirazda kanıt olamıyor.
- **Öneri:** 02:00'de fikstür atılınca her maç için saat kanalında (veya ayrı 'maçlar' forum kanalında) 'H3 · A vs B' özel thread'i açılır; iki takımın C1/C2'si + yetkili rolü eklenir. Thread'de sırayla: saat teklif kartı (mevcut butonlar), ev sahibinin 'Oda Kodu Paylaş' butonu (öneri 15), 30 dk hatırlatması, 'Hazırız' / 'Rakip Gelmedi' (öneri 1), sonuç bildirimi bağlantısı, itiraz thread'i bağlantısı. Kural kartına: 'yalnızca thread içindeki anlaşma geçerlidir, DM geçersizdir'. Maç kesinleşince (onay + itiraz süresi) thread otomatik arşivlenir; `matches.thread_id` DB'de tutulur, silinirse yeniden açılır. Discord thread sayısı sınırı için hafta kapanınca kapatılır.
- **Kimler böyle yapıyor:** Tourney Bot (maç başına thread + Score/Forfeit butonları), Toornament Match Lobby, RoHaxball/League 1/FRH (maç günü konusu), ESEA (maç odası tek resmi kanal, Discord/Steam anlaşmaları geçersiz), MLE 6.6 (LO'nun gördüğü saat kanalı, DM geçersiz), Battlefy (itirazda özel sohbet), Haxball Brasil 'memorial' arşivi

### 9. Varsayılan maç saati: hiç teklif gelmezse süre dolmasın, saat otomatik kilitlensin

- **Alan:** saat · **İş:** küçük · **Temellere sadakat:** Dokunur: 'teklif yok → süre doldu → 0-0' davranışı 'teklif yok → varsayılan saat → oynanır/no-show' olur; teklif sistemi aynen kalır (kullanıcı kararı).
- **Bugün:** İki kaptan da teklif vermezse 'süre doldu' oluyor ve maç 02:00'de 0-0'a düşüyor (öneri 5 ile puansız). Yani pasif iki kaptan maçı hiç oynamadan kapatabiliyor; diğer liglerde bu durumda maç 'varsayılan saatte' oynanır ve gelmeyen hükmen kaybeder.
- **Öneri:** Lig ayarı `default_kickoff` (öneri 22:00, 20:00–02:00 aralığında). 20:00'de hiç teklif yoksa saat ayarlaması `auto` ile varsayılan saate kilitlenir, günün maçları kartına 'Varsayılan saat' etiketiyle düşer; sonrası öneri 1'deki no-show akışı işler. Tek teklif + cevapsız → hükmen (mevcut) ve iki teklif → ortası (mevcut) değişmez. Ek: yetkili panelinde 'Saat Ata' butonu — kaptanlar anlaşamadığında yetkili tek tıkla saat kilitler (ör. tartışmalı ertelemede).
- **Kimler böyle yapıyor:** FM Haxball S39 k.2.7 (21:00 CET), League 1 (Pzt–Çar 20:00), FRH, RSI (21:00 CET), RoHaxball, RSC (Pzt/Çar 22:00 ET), CROSSFIRE (anlaşamazsa admin belirler), CEA, GGCORP, Liga Proclub Malaysia

### 10. Kopma / yarım kalan maç / tekrar maç kuralı ve sonuç formunda 'tekrar' işareti

- **Alan:** sonuç / adalet · **İş:** orta · **Temellere sadakat:** Çekirdeği değiştirmez: erteleme mekanizması yeniden kullanılır; yalnızca 'yetkili kaynaklı erteleme hak düşürmez' istisnası eklenir.
- **Bugün:** Mamoball mobil, kopmalar sık; bağlantı kopunca ne olacağı (tekrar mı, kalan süre mi, terk = hükmen mi) yazılı değil ve bot akışında karşılığı yok. Tartışmalar yetkiliye sözlü geliyor.
- **Öneri:** Kural kartı (sayılar kullanıcı kararı): ilk 2 dk ve 0-0'da kopma → maç baştan; sonrasında kalan süre yeni odada oynanır, önceki goller korunur; 3 kez kopan taraf yetkiliye bırakılır; odayı bilerek terk eden taraf hükmen. Bot: sonuç bildirim formunda 'Bu maçta kopma/tekrar oldu' işareti + ek ss (iki odanın skor ekranı) alanı; yetkili kartında 'Tekrar Oynatılsın' kararı → maç yeniden planlanır (`postponed` gibi sıradaki haftaya, ama erteleme hakkı düşmez, `rescheduled_by_staff` bayrağı). Yarım kalan maç 7 gün (bizde: bir sonraki hafta) içinde tamamlanmazsa yetkili karar verir.
- **Kimler böyle yapıyor:** VPG 1.4 (ilk 10 dk & 0-0 çıkış, 2. yarı çökmesi kuralı, video kanıt), Liga Proclub Malaysia (hafta başına 2 restart, goller eklenir, sebepsiz çıkana +2 gol), FM Haxball 1.10 (2 dk reconnect, terk → +3 gol), MLE 6.11 ('play it out'), Pro11 4.6, ESEA (kesilen maç 7 günde tamamlanır), CBH fair-play, Copa Sudamericana (ping > 250 host değişir)

### 11. Transfer penceresi ve kaptan başlatmalı kadro/kaptan/ad-logo değişiklik talebi

- **Alan:** takım / sezon yapısı · **İş:** büyük · **Temellere sadakat:** Çekirdeği değiştirmez: takım başvurusu ve 4-7 kadro aynı; sezon içi değişiklik yetkili onaylı bir katman olarak eklenir.
- **Bugün:** Başvuru kapanınca kadro sabitleniyor; sezon içi oyuncu ekleme/çıkarma, kaptan devri veya logo değişikliği yalnızca yetkilinin 'takım düzenle' yetkisiyle elle yapılıyor. Pencere, limit, 'aynı devrede iki takımda oynama yasağı' ve transfer sonrası istatistiğin hangi takıma yazıldığı tanımsız.
- **Öneri:** Kural: devre arasında yetkilinin açıp kapadığı transfer penceresi (öneri: 1. devre bitince 2 gün); takım başına devre başı 2 transfer; oyuncu bir devrede yalnız bir takımda oynar; 2. devrenin son 2 haftasında kadro kilidi; kadro 4-7 sınırı korunur; sezon başı kaptanı sezon içinde takım değiştiremez. Akış: kaptan panelinde 'Kadro Değişikliği Talep Et' → tür (oyuncu ekle / çıkar / kaptan devret / ad-logo) → eklenen oyuncuya 'Kabul Et' DM/buton (3 gün) → eski takım kaptanı onayı (kadrodaysa) → yetkili 'Onayla/Reddet' → rol, takma ad, takım ikonu otomatik → denetim kanalına kart. Veri: `team_members`'a `from_round/to_round` (tarih aralıklı üyelik); istatistik girildiği takımda kalır, /profil sezon geçmişini gösterir. Pencere dışı talepler reddedilir.
- **Kimler böyle yapıyor:** VPG 2.4 (hafta bazlı pencere), Pro11 (sezon başına 5-8 transfer), FM Haxball 6.2/8.8 (devrede tek takım, kaptan kilidi), RoHaxball/League 1/FRH (2 pencere, 30 dk-1 saat önce ekleme, 3 gün kabul), ESEA (haftada 3 ekleme, 7 gün cooldown, 2 hafta kilit), RSC roster lock, LeagueRepublic (active from/to, istatistik girildiği takımda), League Utils/RSCBot 'transaction' sistemi, CEA (1. haftadan sonra Game Lead onayı)

### 12. Serbest oyuncu havuzu: takımsız onaylı oyuncular için rol + sabit liste

- **Alan:** takım · **İş:** küçük · **Temellere sadakat:** Çekirdeği değiştirmez: yalnızca mevcut oyuncu/takım verisinden türetilen bir rol ve liste.
- **Bugün:** Kaydı onaylı ama takımı olmayan oyuncular görünmez; kaptanlar eksik kadroyu tamamlamak için kimin boşta olduğunu bilmiyor. Transfer penceresi (öneri 11) ve misafir oyuncu (öneri 16) bu havuza ihtiyaç duyar.
- **Öneri:** Kayıt onaylanıp herhangi bir onaylı takımda olmayan oyuncuya otomatik 'Serbest Oyuncu' rolü; takıma girince rol düşer. 'Serbest oyuncular' kanalında bot tarafından düzenlenen sabit mesaj: mevki gruplu liste (GK/DEF/OS/FW), oyun içi isim, #ID, kayıt tarihi; oyuncu isterse 'Takım arıyorum' butonuyla listede öne çıkar (ışık), 'Aramıyorum' ile gizlenir. Transfer talep formunda oyuncu seçimi bu havuzdan select menüsüyle (25 sınırı için mevki filtresi).
- **Kimler böyle yapıyor:** FM Haxball (free agent başvurusu ve imza kapanış saati), RSC 1.1.9 / RSCBot '<Tier>FA' rolleri, RoHaxball/League 1 (serbest oyuncu her zaman katılır), Tourney Bot havuzdan otomatik doldurma, HBSL draft (önerilmez)

### 13. Hükmen/bildirmeme birikiminde otomatik tetik ve dağıtan kaptana yaptırım

- **Alan:** disiplin / takım · **İş:** orta · **Temellere sadakat:** Çekirdeği değiştirmez: takım kapatma + slot devri aynen kullanılır; yalnızca tetikleyici ve bir yasak işareti eklenir.
- **Bugün:** Devre başına 3 hükmen hakkı sayılıyor ama hak bitince ne olacağı bot tarafında tetiklenmiyor; takım kapatma tamamen yetkilinin fark etmesine bağlı. Kapatılan takımın kaptanına/oyuncularına yaptırım ve kapatılan takımın önceki sonuçlarının politikası yazılı değil.
- **Öneri:** Kural: bir devrede 3 hükmen (kaptan verdiği + no-show + bildirmeme birlikte) → yetkili kanalına otomatik 'Takımı kapat?' kartı (tek tık kapat / uyar / yok say); sezonda 4 → otomatik kapatma (ayarla açılır). Kapatılan takımın oynanmış sonuçları korunur, tabloda 'Diskalifiye' etiketi (Pas Liga modeli; FM'in devre bazlı silme modeli alternatif). Dağıtan C1/C2'ye `captain_ban_until_season` işareti: sonraki sezon takım başvurusunda kaptan olarak seçilemez (form otomatik reddeder), oyuncu olarak serbest. Takım rolünün altına 'Kapatıldı' notu; puan tablosunda kapatılan takımın satırı gri.
- **Kimler böyle yapıyor:** FM Haxball S39 8.4/6.10 (devrede 3 / sezonda 4 defloss → dağılma, kaptanlık yasağı), ESEA (3 hükmen → 'dead' takım, hafta sonunda işlenir), VPG 7/11.4 (dağılma: oyuncu 1 sezon, yönetici 2 ay), League 1 / Liga HaxBall PL (3 → ihraç), Liga Proclub Malaysia (4 birikim → ihraç + gelecek sezon yasak), Pas Liga 8.p (sonuçlar korunur + 'Diskalifiye'), Şirketler/Prime (2 hükmen → ihraç)

### 14. Karşılıklı erteleme (hak düşmeyen) ve devre sonu telafi günü

- **Alan:** fikstür · **İş:** orta · **Temellere sadakat:** Çekirdeği değiştirmez: 3 erteleme, sıradaki haftaya kayma, tek seferlik erteleme aynı; yalnızca 'rakip onaylı' bir istisna ve isteğe bağlı ek gün.
- **Bugün:** Erteleme tek taraflı ve her zaman hak düşürüyor; iki kaptan da isteyerek ertelemek istediğinde biri haksız yere hak kaybediyor. Devre sonunda biriken ertelenmiş maçlar için ayrılmış gün yok.
- **Öneri:** Kural: 'Ertele' butonuna basınca rakip kaptana 'Kabul / Red' (1 saat, cevapsız = red); kabul ederse 'karşılıklı erteleme' olur ve iki tarafın da hakkı düşmez, red ederse mevcut tek taraflı erteleme (hak düşer). Karşılıklı erteleme devre başına 1 ile sınırlı; devrenin son haftası ve sezon sonu kilidi korunur. Devre sonunda yetkili isterse 'Telafi günü' açar: o gün yalnızca ertelenmiş/tekrar maçları için fikstür kartı üretilir, normal hafta numarası ilerlemez (bye mantığı), saat akışı aynen işler.
- **Kimler böyle yapıyor:** GCS (iki kaptan onayı + mod teyidi), RSI/RoHaxball (rakip onayı şart), RSC 4.7.3.7 (Contingency Day), MLE 1.5 (bye haftasında sayaçlar ilerlemez), FM Haxball (son gün ertelenemez), CEA #reschedule-and-forfeit kanalı

### 15. Ev sahibi odayı kurar: 'Oda Kodu Paylaş' butonu ve host kuralı

- **Alan:** saat / yönetim · **İş:** küçük · **Temellere sadakat:** Çekirdeği değiştirmez: fikstür ve saat akışına tek buton eklenir.
- **Bugün:** Berger fikstüründe ev/deplasman var ama 'odayı kim kurar, kod nereye yazılır, ping yüksekse ne olur' tanımsız; kod DM'lerde dolaşıyor, geç kalma tartışmalarında 'kod gelmedi' savunması kanıtlanamıyor.
- **Öneri:** Kural: ev sahibi takım odayı maç saatinden en geç 5 dk önce kurar ve kodu maç kartındaki/thread'deki 'Oda Kodu Paylaş' butonuyla girer (yalnız iki takım + yetkili görür, zaman damgalı). Kod süresinde paylaşılmadıysa deplasman odayı kurabilir ve no-show sayacı ev sahibi aleyhine işler. Maç başına 1 'yeniden kurma' hakkı (kopma/ping); host değişimi iki kaptanın butonla kabulüyle. Rövanşta ev sahibi değiştiği için adalet Berger'den gelir.
- **Kimler böyle yapıyor:** MLE 6.3 (ev sahibi lobiyi kurar, sonuçtan sorumlu, 1 sunucu testi + 1 sıfırlama), RSC 4.7.4 / CEA (ev sahibi lobi kurar), RSCBot addMatch (oda adı/şifre otomatik), FM Haxball 1.2 (host anlaşmayla), VPG 1.5.3 (80+ ping → host değişir), Copa Sudamericana (ev sahibi hakem, deplasman kayıt)

### 16. Eksik kadro ve tek maçlık misafir oyuncu (stand-in)

- **Alan:** takım / adalet · **İş:** orta · **Temellere sadakat:** Çekirdeği değiştirmez: 4-7 kadro ve kayıt sistemi aynı; misafir, maça bağlı geçici bir istisna kaydıdır.
- **Bugün:** 4 kişi tamamlanamazsa ne olacağı yazılı değil; kadro dışı biriyle oynamak kontrolsüz (yalnızca istatistik formunda seçilemiyor). Kaptanlar 'bir kişilik' sorununu ya hükmenle ya kural dışı oyuncuyla çözüyor.
- **Öneri:** Kural: maç saati + 15 dk'da 4 kişi yoksa hükmen (öneri 1); 3v4 oynamayı rakip kaptan butonla kabul edebilir (kayıt altına alınır, istatistikler sayılır). Misafir: kaptan maçtan en az 1 saat önce maç kartında 'Misafir Oyuncu Talep Et' → serbest oyuncu havuzundan (öneri 12) seçim → rakip kaptan 'Kabul/Red' + yetkili onayı → sezonda takım başına en fazla 2 kez, aynı oyuncu bir devrede en fazla 2 farklı takıma misafir; misafirin istatistiği 'misafir' bayrağıyla yazılır (krallıkta sayılır, haftanın takımında takım ikonu yerine misafir işareti). Kayıtsız/kadro dışı oyuncu oynatıldığı itirazla kanıtlanırsa 3-0 + ceza puanı.
- **Kimler böyle yapıyor:** ESEA League Stand-in (3 token, maç bitince düşer), RSC 4.4.8 (tek günlük geçici sözleşme), NeatQueue /substitute (aday kabul eder), CRL /sub, FM Haxball 1.21 (3 oyuncu → 3-0), FRH/RSI (3v4 başlanmaz), CBH 'coringa' ortak oyuncu, Pro11 9.8 (kayıtsız oyuncu 3 ceza puanı + hükmen), Kurumsal Lig (3'e düşen takım hükmen)

### 17. Canlı puan durumu: her onayda düzenlenen sabit mesaj

- **Alan:** görünürlük · **İş:** küçük · **Temellere sadakat:** Çekirdeği değiştirmez: 02:00 görselleri ve şablonlar aynı; ek bir mesaj güncelleme.
- **Bugün:** Puan tablosu yalnızca 02:00'de yeni görsel olarak atılıyor; gün içinde onaylanan/geri alınan sonuçlar, hükmenler ve cezalar ertesi güne kadar tabloda görünmüyor. Kullanıcı 'şu an kaçıncıyız' için bir sonraki paylaşımı bekliyor.
- **Öneri:** Puan durumu kanalında bot tarafından sabitlenen 'CANLI PUAN DURUMU' mesajı: `guild_settings.live_standings_message_id` DB'de; her yetkili onayı, onay geri alma, hükmen, ceza/puan düzeltme ve takım kapatma sonrası aynı mesaj yeniden çizilir (mevcut görsel şablonu + 'Son güncelleme <t:R>' satırı, 'itirazlı maç' dipnotu). Mesaj silinmişse yeniden atılıp sabitlenir; MANAGE_MESSAGES izni kurulum kontrolünde doğrulanır. 02:00 günlük paylaşımı aynen devam eder (arşiv değeri). Aynı yaklaşım 'krallık' için isteğe bağlı.
- **Kimler böyle yapıyor:** PitBot 'living standings' (sonuç/ceza anında düzenlenir), Scoreboards.dev (gerçek zamanlı), Bosspile (sabitlenmiş mesajı bulup düzenler), vpc-bot /repin-message, MyProClubs canlı tablo, Discord Message docs (pin/edit izinleri)

### 18. /profil ve /takim komutları: oyuncu kariyer kartı ve takım özeti

- **Alan:** istatistik / görünürlük · **İş:** orta · **Temellere sadakat:** Çekirdeği değiştirmez: mevcut match_stats/standings verisinden salt okunur türetim.
- **Bugün:** İstatistik yalnızca günlük krallık görsellerinde çıkıyor; oyuncu kendi maç/gol/asist/CS/maçın adamı sayısını, takım kendi formunu, averajını, kalan hükmen/erteleme haklarını sorgulayamıyor. Mevcut ID kartı sezon verisi taşımıyor.
- **Öneri:** /profil [@oyuncu] (herkese açık, ephemeral seçenekli): ID kartı şablonuna sezon satırı — takım, mevki, oynanan maç, gol, asist, CS, maçın adamı sayısı, haftanın takımı sayısı, men cezası/ceza puanı; ileride sezon geçmişi (öneri 19). /takim [ad]: kadro (C1/C2 işaretli), lig sırası, O-G-B-M, averaj, son 5 maç formu (G/B/M), kalan hükmen ve erteleme hakkı, sıradaki maç + saati, transfer hakkı. Aynı veriyi yetkili panelinden takım kartında da göster. /karsilastir @a @b isteğe bağlı.
- **Kimler böyle yapıyor:** NeatQueue /stats, /compare, MyProClubs !stats !team-info, PitBot sürücü kartları, LeagueBot PIL oyuncu kartı, haxballonline.com.tr /stats, haxligim krallık sayfaları, vpc-bot /show-score

### 19. Sezon kapanışı: tablo kilitle, sezon özeti kartı, onur listesi, arşiv ve /gecmis

- **Alan:** sezon yapısı / istatistik · **İş:** orta · **Temellere sadakat:** Çekirdeği değiştirmez: mevcut istatistik/şablon altyapısı ve sezon tablosu üzerine bir kapanış adımı.
- **Bugün:** Lig bitince şampiyon ilanı, sezonun takımı, final krallar ve kalıcı onur listesi yok; tabloyu 'kesinleştir ve kilitle' adımı yok (onay geri alma sezon bittikten sonra da tabloyu değiştirebilir). 15. sezon olmasına rağmen DB 2026-09-18'den beri temiz; geçmiş sezon şampiyon/krallar arşivi ve 'tüm zamanlar' tablosu yok.
- **Öneri:** Yetkili panelinde 'Ligi Kapat': tüm maçlar kararlaşmış ve açık itiraz yoksa (aksi halde liste gösterir) tablo dondurulur (`leagues.status='completed'`, `locked_at`), sonrasında düzenleme yalnızca 'Kilidi Aç' ile ve denetim kaydıyla. Kapanışta tek seferlik 'Sezon Özeti' paketi (mevcut şablon stiliyle): final tablo, şampiyon, gol/asist/CS kralı (öneri 21'deki min maç şartıyla), sezonun takımı (haftanın takımı puanlarının toplamı), en uzun galibiyet serisi, en az gol yiyen, hükmen sayısı. 'Onur Listesi' kanalına kalıcı kart; 'Şampiyon S15' kalıcı rolü + gol kralı rozet rolü. `season_archive` tablosu (sezon, lig, sıralama JSON, krallar, TOTW sayıları) → /gecmis [sezon] ve /gecmis oyuncu @x ('tüm zamanlar'). Geçmiş 14 sezon için yetkili elle 'arşiv kaydı ekle' formu. Oyuncuya isteğe bağlı DM 'Senin sezonun' kartı. CSV dışa aktarma (tablo, fikstür+sonuç, istatistik) aynı butondan.
- **Kimler böyle yapıyor:** Toornament Group/Round Validation (kilit), PitBot (şampiyon kartı, Hall of Fame, 'Season Wrapped'), LeagueRepublic (sezon → lig hiyerarşisi, eski sezon listeleri korunur), CRL /newseason (final snapshot, top-10 rolü), MyProClubs (Team of the Season, geçmiş arşiv, export), RSC Hall of Fame, fantasy_football_chat_bot sezon ödülleri, FM Haxball ödül oylaması (yalnız kaptan oyu)

### 20. Ligler arası terfi/küme ilişkisi + isteğe bağlı ilk-4 play-off modülü

- **Alan:** sezon yapısı · **İş:** büyük · **Temellere sadakat:** Çekirdeği değiştirmez: çift devreli Berger ligi aynen kalır; play-off ve terfi/küme lig bitiminden sonra çalışan ek aşamalardır.
- **Bugün:** Sezonda birden çok lig var ama 1. lig / 2. lig arasında terfi-küme tanımı, tabloda çizgi ve kesinleşme işareti yok; sezon sonunda 'gelecek sezon kim hangi ligde' elle karar veriliyor. Play-off/final günü yok, şampiyonluk sessizce tabloyla bitiyor.
- **Öneri:** Lig ayarı: `promote_count`, `relegate_count`, `parent_league`/`child_league`. Puan tablosu görselinde terfi/küme çizgileri; matematiksel kesinleşince (kalan maçların en iyi/en kötü senaryosu) şampiyon yıldızı, yeşil/kırmızı ok. Sezon kapanışında (öneri 19) bot 'sonraki sezon yerleşim önerisi' kartı üretir; yetkili onaylar, sonraki sezon takım başvurusunda takıma 'önceki lig: 1. Lig (korundu/düştü)' etiketi ve üst lig slotu için 'önceki kadrodan en az 2 oyuncu (C1/C2 dahil)' şartı (takım adı devrini engeller). Play-off (ayar, varsayılan kapalı): lig bitince ilk 4 → yarı final (1-4, 2-3) + final, tek maç veya 2 maç; seed tabloya göre; saat ayarlama ve sonuç bildirimi aynen aynı akış, `matches.stage='playoff'`; play-off maçlarında erteleme yok, no-show hükmen. Ligle paralel kupa aynı modülle ileride eklenebilir.
- **Kimler böyle yapıyor:** ESEA move-up/move-down (grubun 1.-2.'si çıkar, <4 galibiyet düşer; üst slot için önceki kadrodan 2 oyuncu), LeagueRepublic (terfi/küme çizgileri, Auto Mode kesinleşme ikonları, takımlar otomatik taşınmaz), FM Haxball S39 (Div 1 son iki düşer), Liga HaxBall PL (fazla başvuru = alt lig), RSC/GCS/CEA play-off formatları, Toornament Group Stage + Playoffs / Gauntlet

### 21. Krallık ve ödüller için yazılı ölçütler: minimum maç şartı, hükmen dışlaması, formül dipnotu

- **Alan:** istatistik / adalet · **İş:** küçük · **Temellere sadakat:** Çekirdeği değiştirmez: hesaplar aynı, bir filtre ve bir dipnot.
- **Bugün:** Sezon sonu gol/asist/CS kralı için minimum maç şartı yok (2 maçta 5 gol atan kral olabilir); hükmen maçlarının sayılmadığı ve maçın adamı / haftanın takımının nasıl hesaplandığı kullanıcıya görünür değil.
- **Öneri:** Ayar: sezon sonu krallıkta 'en az X maç' (öneri: o takımın oynadığı maçların %50'si; haftalık tablolarda şart yok). Krallık görsellerinin altına tek satır: 'Hükmen ve bildirilmeyen maçlar sayılmaz · Maçın adamı = gol+asist+CS, eşitlikte takım galibiyeti · Haftanın takımı = mevki başına en yüksek puan'. Haftanın takımına giren oyuncuya 'TOTW puanı' (+1) tutulup sezonun takımı için toplanır (öneri 19). Kural kartı (öneri 25) ile aynı metin.
- **Kimler böyle yapıyor:** MLE 7.2.4 (play-off için 15 maç şartı, NCP sayılmaz), Pas Liga 11.b (en az 10 maç), FM Haxball Fantasy/TOTW (formül + TOTW bonusu), VPG (hükmen galibiyeti sınırlı puan, istatistik yok), SportEasy MOTM (şeffaf kural)

### 22. Yetkili araçları: hükmen/erteleme geri alma, zamanlayıcıyı elle tetikleme, kurulum kontrolü, rate-limit logu

- **Alan:** yönetim / otomasyon · **İş:** orta · **Temellere sadakat:** Çekirdeği değiştirmez: mevcut denetim/geri alma kalıbının hükmen ve ertelemeye genişletilmesi.
- **Bugün:** Sonuç onayı geri alınabiliyor ama yanlış verilen hükmen veya erteleme kararı geri alınamıyor. Canlıda '20:00 sürelerini şimdi işlet / sıradaki haftayı şimdi at' gibi test tetikleyicileri yok; eksik kanal/rol/izin listesi tek yerden görülmüyor; rol hiyerarşisi (bot rolü altta) ve rate-limit hataları sessiz.
- **Öneri:** Yetkili panelinde: (a) 'Hükmeni Geri Al' / 'Ertelemeyi Geri Al' (maç scheduled'a döner, hak iade edilir, sonuç mesajı düzenlenir, denetim kaydı); (b) 'Şimdi işlet' menüsü — 20:00 süre kararı, 02:00 kapanışı, sıradaki hafta paylaşımı, krallık yeniden hesaplama (yalnız ana yönetici, onay sorusu ile); (c) /durum'a 'Kurulum kontrolü': tanımsız kanal/rol, bot rolünün takım rollerinin altında olması, eksik izinler (ManageMessages, ManageRoles, CreateEvents), son yedek zamanı ve `PRAGMA integrity_check` sonucu; (d) `client.on('rateLimited')` ve 50013 hatalarını denetim kanalına özetle; (e) 'Botu duraklat' anahtarı (zamanlayıcı durur, butonlar 'bakımda' der). Hak iadesi `team_rights_used` satırının silinmesiyle.
- **Kimler böyle yapıyor:** CRL6MansQueueBot (/admin unreport, correct-report, audit-log, checklist, stop/start), NeatQueue (/test, /simulate, /info), f1_league_racing_bot (test-mode advance, yedek), OpenSkillBot undo, VibeBot discord.js gotchas (rateLimited, 50013 rol hiyerarşisi), better-sqlite3 backup + integrity_check

### 23. Maç tahmini oyunu ve Discord Etkinliği ile topluluk etkileşimi

- **Alan:** görünürlük / topluluk · **İş:** orta · **Temellere sadakat:** Çekirdeği değiştirmez: tamamen ek katman; hiçbir lig kararını etkilemez.
- **Bugün:** Maçları oynamayan üyeler için lig sadece izlenen bir tablo; kartlarda etkileşim yok, maç saatleri Discord'un yerleşik etkinlik/bildirim sistemine bağlı değil.
- **Öneri:** (a) Günün maçları kartına 'Kim kazanır? A / Berabere / B' butonları (maç saatine kadar, kişi başı 1 oy, değiştirilebilir); sonuç onaylanınca doğru tahmine 3 puan, hafta sonunda ve sezon sonunda 'Tahmin Kralı' tablosu (krallık kanalına ek görsel), oyların dağılımı kartta yüzde olarak görünür. (b) Saati kesinleşen her maç için EXTERNAL tipte Discord etkinliği ('TPL · A vs B', konum 'Mamoball', başlangıç kesin saat, bitiş +1 saat); ertelenince güncellenir, hükmende iptal; 100 etkinlik sınırı için yalnız o günün maçları. İsteğe bağlı: maçtan 15 dk önce yalnız iki takım rolünün gördüğü geçici ses kanalı, sonuç onaylanınca silinir.
- **Kimler böyle yapıyor:** NeatQueue /predictions ve /points (tahmin puanı, çarpanlar), Discord Guild Scheduled Event docs (EXTERNAL, CREATE_EVENTS, 100 aktif sınır), Tourney Bot 'Create Server Event', discord-temp-channels (join-to-create, DB'de kanal listesi), Mamoball Spanish League (haftalık challenge/ödül kültürü)

### 24. Kural kartı ve kimlik kuralları: tüm süreler tek sabit mesajda, kaptan görevleri, sezonda 1 isim/ID değişikliği

- **Alan:** iletişim / kayıt · **İş:** küçük · **Temellere sadakat:** Çekirdeği değiştirmez: mevcut ayarların okunabilir yansıması ve kayıt sistemine küçük bir talep akışı.
- **Bugün:** 20:00, 02:00, 3 hak, hükmen 3-0 gibi kurallar kodda ve dağınık mesajlarda; yeni kurallar (no-show 15 dk, itiraz süresi, transfer penceresi) eklendikçe kaptanların tek bakışta göreceği yer yok. Sezon içi oyun içi isim/ID değişikliği ve 'maçta kayıtlı isimle oynama' kuralı tanımsız.
- **Öneri:** Bot, kurallar kanalında 'TPL Kural Kartı' sabit mesajını ayarlardan otomatik üretir ve her ayar değişiminde düzenler: saat penceresi, teklif sayısı, 20:00/02:00, varsayılan saat, no-show süresi, hükmen skoru, hak sayıları, itiraz süresi, transfer penceresi, tiebreak zinciri, kanıt tanımı ('yalnız bot içi mesajlar geçerli'), kaptan görevleri listesi. Fikstür görselinin altına 'Kurallar → #kurallar' bağlantısı. Kimlik: oyuncu panelinde 'İsim/ID değişikliği talep et' (sezonda 1 hak, yetkili onaylı, eski değer `players.name_history` JSON'a yazılır, takma ad/ID kartı güncellenir); aynı #ID ikinci Discord hesabından kayıt denemesinde otomatik red + yetkiliye uyarı; kural: maç ekran görüntüsündeki isim/ID kayıtlıyla uyuşmazsa itiraz konusu (öneri 2'de tür olarak var).
- **Kimler böyle yapıyor:** MLE Glossary (son tarih sözlüğü), FM Haxball 1.17-1.18 (forum adı = nick, taklit cezası), League 1 (sezonda 1 nick değişikliği), VPG k.4 (yanlış gamertag → hükmen), Pro11 ('Known As' eşleşmesi), RSC 3.2 (kaptan sorumlulukları), RSI 'CONFIRM' taahhüdü, ESEA (Discord/Steam anlaşmaları geçersiz)

## Zaten iyi olan (sektörle uyumlu) noktalar

- Saat ayarlama modeli (sıra tabanlı teklif, 3 teklif hakkı, 20:00 süresi, cevapsız → hükmen, iki teklif → ortası) incelenen liglerin çoğundan daha otomatik; Türk topluluğunun ana sorunu olan 'maçlar denk gelmiyor' problemine doğrudan cevap veriyor.
- 1 hafta = 1 gün ve her gün 02:00'de fikstür + puan tablosu görseli: sabit takvimli duyuru pratiği (CEA, vpc-bot, fantasy bot) zaten var, üstelik kullanıcının kendi şablonlarıyla.
- Devre başına 3 hükmen / 3 erteleme hakkı; ertelenen maç sıradaki haftaya kayar, aynı maç ikinci kez ertelenemez, son haftada erteleme yok — FM/VPG/RoHaxball'daki wildcard sınırlarının karşılığı.
- Hükmen 3-0 standardı (FM, VPG, Malaysia, Pas Liga ile aynı), hükmen maçında oyuncu istatistiği yok ve `matches.status='forfeit'` ayrı tutuluyor (Toornament 'Forfeit' ayrımı).
- Takım kapatma (kalan maçlar hükmen) ve yerine takım geçirme (slot, puan ve kalan maçlar devralınır) — LeagueRepublic 'remove/replace team' ve VPG'nin ilk yarı devralma kuralının karşılığı.
- Kanıt standardı: skor + 2 ekran görüntüsü zorunlu, iki kaptanın da oyuncu istatistiği girmesi, isteğe bağlı KK videosu, yetkili onayı, 02:00 son süresi — Pro11/RSC/RSI kanıt kurallarıyla uyumlu.
- Onay geri alma ve skor düzeltme, aynı sonuç mesajının düzenlenmesi, geç onayda krallığın yeniden hesaplanması, denetim (audit) kanalı — CRL unreport/audit-log ve Toornament 'admin sonradan düzenler' kalıbı.
- Oyuncu kaydı: oyun içi isim + benzersiz #ID + profil resmi + yetkili onayı + rol/takma ad/ID kartı — kimlik eşleşmesi (RoHaxball, FRH, Pro11 'Known As') zaten sağlanıyor; isim düzeltme yetkili panelinden yapılabiliyor.
- Takım başvurusu: 4-7 kişi, C1/C2 kaptan, kapanışta toplu onay, takım rolü ve ikonu — kadro sınırı ve yardımcı kaptan pratiği var.
- Maçın adamı istatistik tabanlı (gol+asist+CS) ve haftanın takımı mevki bazlı: FM'in uğradığı oy manipülasyonuna kapalı; günlük krallık görselleri şablonla üretiliyor.
- Çift devreli Berger fikstürü: rövanşta ev/deplasman değişiyor, tek sayılı takımda bay üretiliyor.
- Yetki katmanı: ana yönetici + yetkili rolü + kişiye özel izinler (oyuncu-düzenle, takım-düzenle) — NeatQueue staffrole / Toornament izin kademelerinin temeli mevcut.
- Buton-önce paneller (kayıt, başvuru, maç, yetkili), deferReply/editReply kullanımı, kapanışta zorunlu çıkış zamanlayıcısı, dosya logu — discord.js üretim pratikleriyle uyumlu.
- Günlük SQLite yedeği (04:00, 14 gün saklama) çevrimiçi backup API ile — çoğu topluluk botunda olmayan bir güvence.
- DM gönderim hataları (başvuru/kayıt reddi) yakalanıp loglanıyor; 'DM'i açıksa' notu düşülüyor.

## Kullanıcıya sorulacak karar noktaları

- Bildirilmeyen maç (02:00): 0-0 ile 1'er puan mı kalsın, 0-0 ama 0 puan mı, yoksa çift hükmen (0-3 / 0-3) mi? Bu, öneri 5'in yönünü belirler.
- Hiç teklif gelmeyen maçta 'süre doldu → 0-0' yerine varsayılan saat (ör. 22:00) devreye girsin mi? Girecekse saat kaç olsun ve yetkilinin 'saat ata' yetkisi olsun mu?
- No-show için bekleme süresi 15 dk mı 20 dk mı? Oda ekran görüntüsü zorunlu olsun mu? No-show ile alınan hükmen, hükmen alan takımın devre hakkından mı düşer (kaptan hükmeni gibi) yoksa ayrı mı sayılır?
- Rakip kaptan skoru onayladığında yetkili onayı yine şart mı, yoksa 'iki kaptan onaylı + 2 saat itiraz yok → otomatik onay' ayarını açmak ister misin?
- İtiraz süresi bir sonraki 02:00 mi (1 hafta = 1 gün mantığıyla) yoksa sabit 24 saat mi? İtiraz açıkken puan tablosunda maç 'itirazlı' olarak gösterilsin mi?
- Eşitlik bozmada ikili averaj (h2h) genel averajın önüne mi (FM S39, UEFA) yoksa arkasına mı (FM S29, Süper Lig'de de averaj önce) konsun? Son kırılım kura mı, yetkili kararı mı?
- Sezonda birden çok lig arasında terfi/küme ilişkisi var mı (1. Lig – 2. Lig gibi)? Varsa kaç takım çıkar/düşer ve play-off (ilk 4) istiyor musun?
- Transfer: devre arası pencere kaç gün açık olsun, takım başına devre başına kaç transfer, 'oyuncu bir devrede tek takımda oynar' ve 'sezon başı kaptanı takım değiştiremez' kuralları uygulansın mı?
- Maç başına thread mevcut saat ayarlama kanalının YERİNE mi geçsin, yoksa kanal kalıp thread'ler ek mi olsun (kanal kalabalığı vs. alışkanlık)?
- Ceza eşikleri: takımda kaç ceza puanı = -1 lig puanı (öneri 10), hakaret = kaç maç men, ırkçılık = sezon yasağı mı? Kapatılan takımın kaptanına sonraki sezon kaptanlık yasağı uygulansın mı?
- Bağlantı kopması kuralı: ilk kaç dakika ve 0-0'da maç baştan; sonrasında kalan süre oynanıp goller korunsun mu? Tekrar kararı erteleme hakkından düşmesin mi?
- Sezon sonu krallık için minimum maç şartı olsun mu (örn. takım maçlarının %50'si)? Hükmen maçlarının sayılmadığı görsele dipnot olarak yazılsın mı?
- Geçmiş 14 sezonun şampiyon / gol kralı / sezonun takımı verisi elle arşive girilsin mi (onur listesi ve 'tüm zamanlar' için)?
- Karşılıklı (rakip onaylı) erteleme hak düşürmesin mi? Devre sonunda biriken ertelenmiş maçlar için 'telafi günü' istiyor musun?
- Misafir (stand-in) oyuncuya izin verilsin mi? Verilecekse sezonda takım başına kaç kez ve rakip kaptan onayı şart mı?
