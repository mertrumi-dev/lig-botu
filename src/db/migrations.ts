// Şema değişiklikleri sırayla burada tutulur. Uygulanan migration'lar
// "schema_migrations" tablosuna yazılır; bir migration yalnızca bir kez çalışır.
// KURAL: Uygulanmış bir migration'ı değiştirmeyin; yeni bir tane ekleyin.

export interface Migration {
  readonly id: number;
  readonly name: string;
  readonly sql: string;
  /** Veri silen migration: uygulanmadan önce (veri varsa) veritabanının tam kopyası alınır. */
  readonly backupBefore?: boolean;
}

export const migrations: readonly Migration[] = [
  {
    id: 1,
    name: "guild_settings",
    sql: `
      CREATE TABLE guild_settings (
        guild_id         TEXT PRIMARY KEY,
        staff_channel_id TEXT,
        staff_role_id    TEXT,
        updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
    `,
  },
  {
    id: 2,
    name: "players",
    sql: `
      ALTER TABLE guild_settings ADD COLUMN registered_role_id TEXT;

      -- Her satır bir kayıt başvurusudur. Onaylanan satır oyuncunun kendisidir;
      -- reddedilen satırlar geçmiş olarak kalır ve yeniden başvuruyu engellemez.
      CREATE TABLE players (
        id               INTEGER PRIMARY KEY,
        guild_id         TEXT NOT NULL,
        discord_user_id  TEXT NOT NULL,
        game_name        TEXT NOT NULL,
        game_id          TEXT NOT NULL,   -- normalize edilmiş: '#' + küçük harf
        avatar_path      TEXT NOT NULL,   -- DATA_DIR'e göre göreli yol
        status           TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
        staff_message_id TEXT,
        decided_by       TEXT,
        decided_at       TEXT,
        reject_reason    TEXT,
        created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );

      -- Veritabanı seviyesinde tekillik: bir Discord hesabının ve bir oyun ID'sinin
      -- aynı anda yalnızca bir aktif (bekleyen veya onaylı) kaydı olabilir.
      CREATE UNIQUE INDEX players_active_user
        ON players (guild_id, discord_user_id) WHERE status IN ('pending', 'approved');
      CREATE UNIQUE INDEX players_active_game_id
        ON players (guild_id, game_id) WHERE status IN ('pending', 'approved');
      CREATE INDEX players_status ON players (guild_id, status);
    `,
  },
  {
    id: 3,
    name: "seasons_and_team_applications",
    sql: `
      -- Sezon: takım başvuruları, ileride fikstür ve puan tablosu buna bağlanır.
      CREATE TABLE seasons (
        id                INTEGER PRIMARY KEY,
        guild_id          TEXT NOT NULL,
        number            INTEGER NOT NULL,
        applications_open INTEGER NOT NULL DEFAULT 0 CHECK (applications_open IN (0, 1)),
        created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        UNIQUE (guild_id, number)
      );

      CREATE TABLE team_applications (
        id               INTEGER PRIMARY KEY,
        season_id        INTEGER NOT NULL REFERENCES seasons (id),
        guild_id         TEXT NOT NULL,
        name             TEXT NOT NULL,
        name_key         TEXT NOT NULL,   -- küçük harf, boşluklar sadeleştirilmiş: tekillik için
        logo_path        TEXT NOT NULL,
        submitted_by     TEXT NOT NULL,   -- Discord kullanıcı ID
        status           TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
        role_id          TEXT,
        staff_message_id TEXT,
        decided_by       TEXT,
        decided_at       TEXT,
        reject_reason    TEXT,
        roster_snapshot  TEXT,            -- red anındaki kadro (JSON), geçmiş için
        created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      CREATE UNIQUE INDEX team_applications_active_name
        ON team_applications (season_id, name_key) WHERE status IN ('pending', 'approved');
      CREATE INDEX team_applications_season_status ON team_applications (season_id, status);

      -- Kadro. Bir oyuncu bir sezonda yalnızca bir takımda olabilir: UNIQUE (season_id, player_id).
      -- Başvuru reddedilince satırları silinir (oyuncular serbest kalır), kadro roster_snapshot'ta saklanır.
      CREATE TABLE team_members (
        team_application_id INTEGER NOT NULL REFERENCES team_applications (id) ON DELETE CASCADE,
        season_id           INTEGER NOT NULL REFERENCES seasons (id),
        player_id           INTEGER NOT NULL REFERENCES players (id),
        role                TEXT NOT NULL CHECK (role IN ('c1', 'c2', 'player')),
        PRIMARY KEY (team_application_id, player_id),
        UNIQUE (season_id, player_id)
      );
    `,
  },
  {
    id: 4,
    name: "log_channel",
    sql: `
      -- Denetim kaydı: yetkililerin bot üzerindeki her işlemi bu kanala kart olarak düşer.
      ALTER TABLE guild_settings ADD COLUMN log_channel_id TEXT;
    `,
  },
  {
    id: 5,
    name: "staff_permissions",
    sql: `
      -- Bot yetkileri kişiye verilir (role değil). Bir kişiye aynı yetki bir kez.
      -- 'ana-yonetici' satırını yalnızca sunucu sahibi ekler/çıkarır; sahibin kendisi burada tutulmaz (her zaman ana yöneticidir).
      CREATE TABLE staff_permissions (
        guild_id        TEXT NOT NULL,
        discord_user_id TEXT NOT NULL,
        permission      TEXT NOT NULL,
        granted_by      TEXT NOT NULL,
        granted_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        PRIMARY KEY (guild_id, discord_user_id, permission)
      );
    `,
  },
  {
    id: 6,
    name: "captain_role",
    sql: `
      -- Takım onayında C1 ve C2 kaptanlara verilecek rol (/ayar kaptan-rol).
      ALTER TABLE guild_settings ADD COLUMN captain_role_id TEXT;
    `,
  },
  {
    id: 7,
    name: "id_channel",
    sql: `
      -- ID kanalı: onaylanan oyuncunun profil resmi + isim + ID kartı buraya düşer.
      ALTER TABLE guild_settings ADD COLUMN id_channel_id TEXT;
      -- Kartın mesaj ID'si: yetkili isim/ID güncellediğinde aynı kart düzenlenir.
      ALTER TABLE players ADD COLUMN id_log_message_id TEXT;
    `,
  },
  {
    id: 8,
    name: "leagues",
    sql: `
      -- Lig: sezona bağlı, onaylı takımlardan kurulur. 'waiting' → başlatılınca 'active' (fikstür üretilir).
      CREATE TABLE leagues (
        id                   INTEGER PRIMARY KEY,
        guild_id             TEXT NOT NULL,
        season_id            INTEGER NOT NULL REFERENCES seasons (id),
        name                 TEXT NOT NULL,
        name_key             TEXT NOT NULL,
        team_count           INTEGER NOT NULL,
        fixture_channel_id   TEXT NOT NULL,   -- haftalık fikstürün atılacağı kanal
        standings_channel_id TEXT NOT NULL,   -- haftalık puan durumunun atılacağı kanal
        status               TEXT NOT NULL CHECK (status IN ('waiting', 'active', 'finished')),
        created_by           TEXT NOT NULL,
        started_at           TEXT,
        next_post_at         TEXT,            -- sıradaki haftalık paylaşım zamanı (UTC)
        last_posted_round    INTEGER NOT NULL DEFAULT 0,
        created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      CREATE UNIQUE INDEX leagues_active_name ON leagues (season_id, name_key) WHERE status != 'finished';
      CREATE INDEX leagues_season ON leagues (season_id, status);

      -- Ligin takımları. Bir takım sezonda tek ligde: UNIQUE (season_id, team_application_id).
      CREATE TABLE league_teams (
        league_id           INTEGER NOT NULL REFERENCES leagues (id) ON DELETE CASCADE,
        season_id           INTEGER NOT NULL REFERENCES seasons (id),
        team_application_id INTEGER NOT NULL REFERENCES team_applications (id),
        PRIMARY KEY (league_id, team_application_id),
        UNIQUE (season_id, team_application_id)
      );
    `,
  },
  {
    id: 9,
    name: "matches",
    sql: `
      -- Fikstür: lig başlatılınca üretilir. round = hafta; half = devre (1/2). Skorlar sonuç girilince dolar.
      CREATE TABLE matches (
        id           INTEGER PRIMARY KEY,
        league_id    INTEGER NOT NULL REFERENCES leagues (id) ON DELETE CASCADE,
        round        INTEGER NOT NULL,
        half         INTEGER NOT NULL CHECK (half IN (1, 2)),
        home_team_id INTEGER NOT NULL REFERENCES team_applications (id),
        away_team_id INTEGER NOT NULL REFERENCES team_applications (id),
        home_score   INTEGER,
        away_score   INTEGER,
        status       TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'played', 'postponed', 'forfeit')),
        UNIQUE (league_id, round, home_team_id),
        UNIQUE (league_id, round, away_team_id)
      );
      CREATE INDEX matches_league_round ON matches (league_id, round);
    `,
  },
  {
    id: 10,
    name: "league_team_slots",
    sql: `
      -- Lig devam ederken takım kapatma / yerine takım geçirme. Her league_teams satırı bir "slot" sahibidir:
      --   active   → ligde oynuyor
      --   closed   → kapatıldı; yerine takım gelene kadar maçları hükmen (sırası geldikçe)
      --   replaced → yerine başka takım geçti (replaced_by); yeni takım slotu ve puanı devralır
      ALTER TABLE league_teams ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed', 'replaced'));
      ALTER TABLE league_teams ADD COLUMN closed_at TEXT;
      ALTER TABLE league_teams ADD COLUMN closed_by TEXT;
      ALTER TABLE league_teams ADD COLUMN replaced_by INTEGER REFERENCES team_applications (id);
      ALTER TABLE league_teams ADD COLUMN replaces INTEGER REFERENCES team_applications (id);
      ALTER TABLE league_teams ADD COLUMN joined_round INTEGER;
    `,
  },
  {
    id: 11,
    name: "match_reports",
    sql: `
      ALTER TABLE guild_settings ADD COLUMN result_review_channel_id TEXT;
      ALTER TABLE guild_settings ADD COLUMN results_channel_id TEXT;

      -- Maç sonucu bildirimi: kaptan skor + ekran görüntüleri (+ KK videoları) gönderir → 'pending' (onay kanalı).
      -- Yetkili onaylayınca 'approved' ve matches satırına skor yazılır. Maç başına en fazla bir bildirim.
      CREATE TABLE match_reports (
        id                INTEGER PRIMARY KEY,
        match_id          INTEGER NOT NULL UNIQUE REFERENCES matches (id) ON DELETE CASCADE,
        league_id         INTEGER NOT NULL REFERENCES leagues (id) ON DELETE CASCADE,
        round             INTEGER NOT NULL,
        home_team_id      INTEGER NOT NULL REFERENCES team_applications (id),
        away_team_id      INTEGER NOT NULL REFERENCES team_applications (id),
        home_score        INTEGER NOT NULL,
        away_score        INTEGER NOT NULL,
        reported_by       TEXT NOT NULL,     -- Discord kullanıcı ID (kaptan)
        reporter_team_id  INTEGER NOT NULL,
        status            TEXT NOT NULL CHECK (status IN ('pending', 'approved')),
        review_message_id TEXT,
        decided_by        TEXT,
        decided_at        TEXT,
        created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );

      -- Takım başına istatistik durumu: submitted_at dolunca kaptan "tamam" demiştir.
      CREATE TABLE match_report_teams (
        report_id    INTEGER NOT NULL REFERENCES match_reports (id) ON DELETE CASCADE,
        team_id      INTEGER NOT NULL REFERENCES team_applications (id),
        submitted_by TEXT,
        submitted_at TEXT,
        PRIMARY KEY (report_id, team_id)
      );

      -- Oyuncu istatistikleri (gol / asist / CS). Oyuncu başına tek satır; tekrar girilirse üzerine yazılır.
      CREATE TABLE match_stats (
        report_id    INTEGER NOT NULL REFERENCES match_reports (id) ON DELETE CASCADE,
        team_id      INTEGER NOT NULL,
        player_id    INTEGER NOT NULL REFERENCES players (id),
        goals        INTEGER NOT NULL DEFAULT 0 CHECK (goals >= 0),
        assists      INTEGER NOT NULL DEFAULT 0 CHECK (assists >= 0),
        clean_sheets INTEGER NOT NULL DEFAULT 0 CHECK (clean_sheets >= 0),
        PRIMARY KEY (report_id, player_id)
      );

      -- Kanıt dosyaları: iki yarının ekran görüntüsü ve KK videoları (DATA_DIR'e göre yol).
      CREATE TABLE match_media (
        id          INTEGER PRIMARY KEY,
        report_id   INTEGER NOT NULL REFERENCES match_reports (id) ON DELETE CASCADE,
        kind        TEXT NOT NULL CHECK (kind IN ('half1', 'half2', 'video')),
        path        TEXT NOT NULL,
        uploaded_by TEXT NOT NULL,
        created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      CREATE INDEX match_reports_league_round ON match_reports (league_id, round);
    `,
  },
  {
    id: 12,
    name: "result_emojis",
    sql: `
      -- Sonuç mesajı formatı: takım logosu emojisi (bot logodan oluşturur) ve gol/asist/CS emojileri (sunucunun özel emojileri).
      ALTER TABLE team_applications ADD COLUMN emoji_id TEXT;
      ALTER TABLE guild_settings ADD COLUMN goal_emoji TEXT;
      ALTER TABLE guild_settings ADD COLUMN assist_emoji TEXT;
      ALTER TABLE guild_settings ADD COLUMN cs_emoji TEXT;
    `,
  },
  {
    id: 13,
    name: "match_scheduling",
    sql: `
      -- Saat ayarlama: kaptanlar haftanın maçının saatini teklif/kabul ile belirler; süre 20:00 TR (ilk teklif geç gelirse 20:30).
      ALTER TABLE guild_settings ADD COLUMN schedule_channel_id TEXT;       -- saat ayarlama kanalı
      ALTER TABLE guild_settings ADD COLUMN daily_matches_channel_id TEXT;  -- günün maçları kanalı

      -- Ertelenen maç sıradaki haftada oynanır: play_round = oynanacağı hafta (NULL → round). Fikstür/tablo round'u kullanır.
      ALTER TABLE matches ADD COLUMN play_round INTEGER;

      -- Maç başına saat ayarlama durumu; hafta paylaşılınca 'open' açılır (ertelenen maç sıradaki haftada yeniden açılır).
      --   open → agreed (kabul) | auto (anlaşma yok, ilk tekliflerin ortası) | forfeit (hükmen verildi / cevapsız kaldı)
      --        | postponed (ertelendi; sıradaki haftada yeniden open) | expired (süre doldu, teklif yok)
      CREATE TABLE match_scheduling (
        match_id           INTEGER PRIMARY KEY REFERENCES matches (id) ON DELETE CASCADE,
        league_id          INTEGER NOT NULL REFERENCES leagues (id) ON DELETE CASCADE,
        play_round         INTEGER NOT NULL,
        status             TEXT NOT NULL CHECK (status IN ('open', 'agreed', 'auto', 'forfeit', 'postponed', 'expired')),
        deadline_at        TEXT NOT NULL,
        time_min           INTEGER,          -- kesinleşen saat: 20:00'den itibaren dakika (0-360)
        resolved_team_id   INTEGER,          -- hükmen veren / erteleyen / cevapsız kalan takım
        resolved_by        TEXT,
        resolved_at        TEXT,
        message_channel_id TEXT,             -- son teklif mesajı (butonları kapatmak için)
        message_id         TEXT,
        opened_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      CREATE INDEX match_scheduling_due ON match_scheduling (status, deadline_at);

      -- Saat teklifleri; en son satır bekleyen tekliftir. Takım başına hafta içinde en fazla 3.
      CREATE TABLE match_proposals (
        id          INTEGER PRIMARY KEY,
        match_id    INTEGER NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
        team_id     INTEGER NOT NULL REFERENCES team_applications (id),
        time_min    INTEGER NOT NULL CHECK (time_min BETWEEN 0 AND 360),
        proposed_by TEXT NOT NULL,
        created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      CREATE INDEX match_proposals_match ON match_proposals (match_id, id);

      -- Devre başına haklar: kaptanın kendi verdiği hükmen ('hukmen') ve erteleme ('ertele'). Cevapsızlık hükmeni hak saymaz.
      CREATE TABLE team_rights_used (
        id         INTEGER PRIMARY KEY,
        league_id  INTEGER NOT NULL REFERENCES leagues (id) ON DELETE CASCADE,
        team_id    INTEGER NOT NULL REFERENCES team_applications (id),
        match_id   INTEGER NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
        half       INTEGER NOT NULL CHECK (half IN (1, 2)),
        kind       TEXT NOT NULL CHECK (kind IN ('hukmen', 'ertele')),
        used_by    TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      CREATE INDEX team_rights_used_team ON team_rights_used (league_id, team_id, half, kind);
    `,
  },
  {
    id: 14,
    name: "one_open_league_per_season",
    sql: `
      -- Sezonda aynı anda tek lig: bekleyen ya da devam eden bir lig varken ikincisi kurulamaz (bitmiş lig engel değil).
      CREATE UNIQUE INDEX leagues_one_open_per_season ON leagues (season_id) WHERE status != 'finished';
    `,
  },
  {
    id: 15,
    name: "positions_and_kings_channel",
    sql: `
      -- Oyuncu mevkisi (4v4): gk / def / os / fw. Kayıtta seçilir; eski kayıtlarda boş, yetkili panelden tamamlar.
      ALTER TABLE players ADD COLUMN position TEXT CHECK (position IN ('gk', 'def', 'os', 'fw'));
      -- Krallık kanalı: her gün fikstürle birlikte istatistik liderleri, maçın adamı ve haftanın takımı görselleri.
      ALTER TABLE guild_settings ADD COLUMN kings_channel_id TEXT;
    `,
  },
  {
    id: 16,
    name: "multi_league_and_result_message",
    sql: `
      -- Kullanıcı kararı (2026-09-20): sezonda birden çok lig olabilir; 14 numaralı migration'ın kısıtı kaldırılır.
      DROP INDEX IF EXISTS leagues_one_open_per_season;
      -- Onaylanan sonucun sonuç kanalındaki mesajı: onay geri alınıp yeniden onaylanınca aynı mesaj düzenlenir.
      ALTER TABLE match_reports ADD COLUMN result_message_id TEXT;
    `,
  },
  {
    id: 17,
    name: "unreported_matches",
    sql: `
      -- Süre sonunda sonucu bildirilmeyen maç: 0-0 'played' ama iki takıma da puan yok (kullanıcı kararı 2026-09-20).
      ALTER TABLE matches ADD COLUMN unreported INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    id: 18,
    name: "forfeit_alerts_live_standings_captain_ban",
    sql: `
      -- Hükmen birikimi kartı bir kez atılır (takım, eşik türü, devre).
      CREATE TABLE team_alerts (
        id         INTEGER PRIMARY KEY,
        league_id  INTEGER NOT NULL REFERENCES leagues (id) ON DELETE CASCADE,
        team_id    INTEGER NOT NULL REFERENCES team_applications (id),
        half       INTEGER NOT NULL,   -- devre eşiği için 1/2, sezon eşiği için 0
        kind       TEXT NOT NULL CHECK (kind IN ('half', 'season')),
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        UNIQUE (league_id, team_id, kind, half)
      );
      -- Canlı puan durumu: puan kanalındaki sabit mesaj.
      ALTER TABLE leagues ADD COLUMN live_standings_message_id TEXT;
      -- Kapatılan takımın kaptanları: bu sezon numarasına kadar (dahil) takım başvurusunda kaptan olamaz.
      ALTER TABLE players ADD COLUMN captain_ban_until_season INTEGER;
    `,
  },
  {
    id: 19,
    name: "opponent_confirm_interruption_disputes",
    sql: `
      -- Rakip kaptan skor teyidi: 'confirmed' (Skoru Onayla) / 'disputed' (Skor Yanlış + kendi skoru).
      ALTER TABLE match_reports ADD COLUMN opponent_confirm TEXT CHECK (opponent_confirm IN ('confirmed', 'disputed'));
      ALTER TABLE match_reports ADD COLUMN confirmed_by TEXT;
      ALTER TABLE match_reports ADD COLUMN disputed_home_score INTEGER;
      ALTER TABLE match_reports ADD COLUMN disputed_away_score INTEGER;
      -- Kopma: 'none' kesintisiz, 'replayed' yeni odada devam (goller korundu), 'unfinished' tamamlanamadı (yetkili tekrar kararı).
      ALTER TABLE match_reports ADD COLUMN interruption TEXT NOT NULL DEFAULT 'none' CHECK (interruption IN ('none', 'replayed', 'unfinished'));

      -- Resmi itiraz: onaylı sonuca kaptan, haftası kapanana kadar kanıtla itiraz açar; onay kanalında thread; yetkili karar verir.
      CREATE TABLE disputes (
        id          INTEGER PRIMARY KEY,
        report_id   INTEGER NOT NULL REFERENCES match_reports (id) ON DELETE CASCADE,
        match_id    INTEGER NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
        league_id   INTEGER NOT NULL REFERENCES leagues (id) ON DELETE CASCADE,
        team_id     INTEGER NOT NULL,
        opened_by   TEXT NOT NULL,
        kind        TEXT NOT NULL,
        description TEXT NOT NULL,
        status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'rejected', 'resolved')),
        thread_id   TEXT,
        decided_by  TEXT,
        decided_at  TEXT,
        decision    TEXT,
        created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      CREATE INDEX disputes_league_status ON disputes (league_id, status);
      CREATE TABLE dispute_media (
        id         INTEGER PRIMARY KEY,
        dispute_id INTEGER NOT NULL REFERENCES disputes (id) ON DELETE CASCADE,
        path       TEXT NOT NULL
      );
    `,
  },
  {
    id: 20,
    name: "match_threads_noshow_mutual_postpone",
    sql: `
      -- Maç başına konu (thread): teklifler, rakip gelmedi, erteleme talebi burada konuşulur (kullanıcı kararı 2026-09-20).
      ALTER TABLE match_scheduling ADD COLUMN thread_id TEXT;
      -- Hükmen sonucunun sonuç kanalındaki mesajı (hükmen geri alınırsa silinir).
      ALTER TABLE match_scheduling ADD COLUMN result_message_id TEXT;
      -- Karşılıklı erteleme talebi: rakip kabul ederse iki tarafın da hakkı düşmez; 1 saat cevapsız / red → tek taraflı (hak düşer).
      ALTER TABLE match_scheduling ADD COLUMN postpone_requested_by INTEGER;
      ALTER TABLE match_scheduling ADD COLUMN postpone_requested_at TEXT;
      ALTER TABLE match_scheduling ADD COLUMN postpone_requested_user TEXT;
      -- "Rakip gelmedi" talebi: kesin saatten 15 dk sonra kaptan oda ekran görüntüsüyle açar; yetkili onaylarsa hükmen (hak düşmez).
      CREATE TABLE noshow_claims (
        id                INTEGER PRIMARY KEY,
        match_id          INTEGER NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
        league_id         INTEGER NOT NULL REFERENCES leagues (id) ON DELETE CASCADE,
        claimant_team_id  INTEGER NOT NULL,
        claimed_by        TEXT NOT NULL,
        screenshot_path   TEXT NOT NULL,
        note              TEXT,
        status            TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'approved', 'rejected')),
        opponent_response TEXT,             -- 'contest' (Geldik / İtiraz) ya da NULL
        opponent_user     TEXT,
        message_id        TEXT,
        decided_by        TEXT,
        decided_at        TEXT,
        created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      CREATE UNIQUE INDEX noshow_claims_open ON noshow_claims (match_id) WHERE status = 'open';
    `,
  },
  {
    id: 21,
    name: "rules_card_identity_requests_season_archive",
    sql: `
      -- Kural kartı: kurallar kanalında sabit mesaj (yetkili paneli → Kural Kartı ile atılır/yenilenir).
      ALTER TABLE guild_settings ADD COLUMN rules_channel_id TEXT;
      ALTER TABLE guild_settings ADD COLUMN rules_message_id TEXT;
      -- Oyuncunun isim/ID değişikliği talebi: sezonda 1 hak (onaylanan değişikliğin sezon numarası).
      ALTER TABLE players ADD COLUMN identity_change_season INTEGER;
      CREATE TABLE identity_requests (
        id               INTEGER PRIMARY KEY,
        player_id        INTEGER NOT NULL REFERENCES players (id) ON DELETE CASCADE,
        season_number    INTEGER NOT NULL,
        new_name         TEXT,
        new_id           TEXT,
        reason           TEXT NOT NULL,
        status           TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
        staff_message_id TEXT,
        decided_by       TEXT,
        decided_at       TEXT,
        created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      CREATE UNIQUE INDEX identity_requests_pending ON identity_requests (player_id) WHERE status = 'pending';
      -- Sezon kapanışı: lig kilitlenir ('finished'), özet arşive yazılır; /gecmis buradan okur.
      ALTER TABLE leagues ADD COLUMN finished_at TEXT;
      CREATE TABLE season_archive (
        id               INTEGER PRIMARY KEY,
        league_id        INTEGER NOT NULL REFERENCES leagues (id) ON DELETE CASCADE,
        season_number    INTEGER NOT NULL,
        league_name      TEXT NOT NULL,
        champion_team_id INTEGER,
        champion_name    TEXT,
        standings_json   TEXT NOT NULL,   -- [{teamId, name, played, won, drawn, lost, gf, ga, points}]
        leaders_json     TEXT NOT NULL,   -- {goals:[{name, team, value}], assists:[...], cleanSheets:[...]}
        season_team_json TEXT NOT NULL,   -- {gk:{name, team}, def:..., os:..., fw:...}
        mvp_counts_json  TEXT NOT NULL,   -- [{name, team, count}]
        created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        UNIQUE (league_id)
      );
    `,
  },
  {
    id: 22,
    name: "scheduling_staff_set",
    sql: `
      -- Yetkili "Saat Ata": taraflar anlaşamazsa saat yönetim tarafından belirlenir (TPL kural kitabı 2.1).
      -- status 'agreed' + staff_set = 1 → saat yetkili tarafından yazıldı (resolved_by = yetkili, resolved_team_id boş).
      ALTER TABLE match_scheduling ADD COLUMN staff_set INTEGER NOT NULL DEFAULT 0 CHECK (staff_set IN (0, 1));
    `,
  },
  {
    id: 23,
    name: "announce_channel",
    sql: `
      -- Duyuru kanalı (isteğe bağlı): takım adı/logo değişikliği, kapanan takım yerine yeni takım, sezon takımları (TPL pl・duyuru).
      ALTER TABLE guild_settings ADD COLUMN announce_channel_id TEXT;
    `,
  },
  {
    id: 24,
    name: "potw_totw_channels",
    sql: `
      -- İsteğe bağlı ayrı kanallar (TPL: haftanın・oyuncusu / haftanın・takımı); boşsa krallık kanalı kullanılır.
      ALTER TABLE guild_settings ADD COLUMN potw_channel_id TEXT;
      ALTER TABLE guild_settings ADD COLUMN totw_channel_id TEXT;
    `,
  },
  {
    id: 25,
    name: "league_channels",
    sql: `
      -- Maç/krallık/duyuru kanalları lige özel (her ligin kendi kategorisi var; kullanıcı kararı 2026-09-20). Lig kartı → Kanallar.
      -- guild_settings'teki eski sütunlar kullanılmaz; mevcut liglere bir kez kopyalanır (geçiş).
      ALTER TABLE leagues ADD COLUMN result_review_channel_id TEXT;
      ALTER TABLE leagues ADD COLUMN results_channel_id TEXT;
      ALTER TABLE leagues ADD COLUMN schedule_channel_id TEXT;
      ALTER TABLE leagues ADD COLUMN daily_matches_channel_id TEXT;
      ALTER TABLE leagues ADD COLUMN kings_channel_id TEXT;
      ALTER TABLE leagues ADD COLUMN potw_channel_id TEXT;
      ALTER TABLE leagues ADD COLUMN totw_channel_id TEXT;
      ALTER TABLE leagues ADD COLUMN announce_channel_id TEXT;
      UPDATE leagues SET
        result_review_channel_id = (SELECT g.result_review_channel_id FROM guild_settings g WHERE g.guild_id = leagues.guild_id),
        results_channel_id       = (SELECT g.results_channel_id       FROM guild_settings g WHERE g.guild_id = leagues.guild_id),
        schedule_channel_id      = (SELECT g.schedule_channel_id      FROM guild_settings g WHERE g.guild_id = leagues.guild_id),
        daily_matches_channel_id = (SELECT g.daily_matches_channel_id FROM guild_settings g WHERE g.guild_id = leagues.guild_id),
        kings_channel_id         = (SELECT g.kings_channel_id         FROM guild_settings g WHERE g.guild_id = leagues.guild_id),
        potw_channel_id          = (SELECT g.potw_channel_id          FROM guild_settings g WHERE g.guild_id = leagues.guild_id),
        totw_channel_id          = (SELECT g.totw_channel_id          FROM guild_settings g WHERE g.guild_id = leagues.guild_id),
        announce_channel_id      = (SELECT g.announce_channel_id      FROM guild_settings g WHERE g.guild_id = leagues.guild_id);
    `,
  },
  {
    id: 26,
    name: "transfers",
    sql: `
      -- Transfer sistemi (2026-09-20): lig kartından transfer dönemi açılır/kapanır; transfer ve fesih kanalları lige özel.
      ALTER TABLE leagues ADD COLUMN transfer_channel_id TEXT;
      ALTER TABLE leagues ADD COLUMN release_channel_id TEXT;      -- fesih kanalı (boşsa transfer kanalı)
      ALTER TABLE leagues ADD COLUMN transfer_open INTEGER NOT NULL DEFAULT 0 CHECK (transfer_open IN (0, 1));
      ALTER TABLE leagues ADD COLUMN transfer_message_id TEXT;     -- transfer kanalındaki butonlu "dönem açık" mesajı

      -- Transfer talepleri: kaptan → bekler → yetkili onaylar (kadroya girer) / reddeder; kaptan iptal edebilir.
      -- 'forced' = yetkili zorunlu transferi (anında onaylı). Oyuncu başına tek bekleyen talep.
      CREATE TABLE transfers (
        id           INTEGER PRIMARY KEY,
        league_id    INTEGER REFERENCES leagues (id) ON DELETE SET NULL,
        season_id    INTEGER NOT NULL REFERENCES seasons (id),
        team_id      INTEGER NOT NULL REFERENCES team_applications (id),
        player_id    INTEGER NOT NULL REFERENCES players (id),
        kind         TEXT NOT NULL CHECK (kind IN ('transfer', 'forced')),
        status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
        requested_by TEXT NOT NULL,
        decided_by   TEXT,
        decided_at   TEXT,
        message_id   TEXT,
        created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      CREATE UNIQUE INDEX transfers_pending_player ON transfers (player_id) WHERE status = 'pending';
      CREATE INDEX transfers_league_status ON transfers (league_id, status);

      -- Fesihler: kaptan feshi, oyuncunun kendini feshi, yetkili zorunlu feshi. Kadro satırı silinir; kayıt burada kalır.
      CREATE TABLE releases (
        id          INTEGER PRIMARY KEY,
        league_id   INTEGER REFERENCES leagues (id) ON DELETE SET NULL,
        season_id   INTEGER NOT NULL REFERENCES seasons (id),
        team_id     INTEGER NOT NULL REFERENCES team_applications (id),
        player_id   INTEGER NOT NULL REFERENCES players (id),
        kind        TEXT NOT NULL CHECK (kind IN ('captain', 'self', 'forced')),
        released_by TEXT NOT NULL,
        reason      TEXT,
        message_id  TEXT,
        created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      CREATE INDEX releases_player ON releases (player_id, id);
    `,
  },
  {
    id: 27,
    name: "elo_rush_ranked",
    sql: `
      -- ELO / Rush / Ranked (2026-09-21): rush = solo kuyruk 4v4 (bot dengeli takım kurar), r1v1..r4v4 = lobi eşleşmesi (FACEIT usulü).
      ALTER TABLE guild_settings ADD COLUMN elo_queue_channel_id TEXT;        -- Rush kuyruk mesajı
      ALTER TABLE guild_settings ADD COLUMN ranked_channel_id TEXT;           -- Ranked lobi paneli ve lobi kartları
      ALTER TABLE guild_settings ADD COLUMN elo_match_channel_id TEXT;        -- maç konuları (thread)
      ALTER TABLE guild_settings ADD COLUMN elo_results_channel_id TEXT;      -- sonuçlar + cezalar
      ALTER TABLE guild_settings ADD COLUMN elo_leaderboard_channel_id TEXT;  -- sabit liderlik tablosu
      ALTER TABLE guild_settings ADD COLUMN elo_queue_message_id TEXT;
      ALTER TABLE guild_settings ADD COLUMN ranked_message_id TEXT;
      ALTER TABLE guild_settings ADD COLUMN elo_leaderboard_message_id TEXT;

      CREATE TABLE elo_ratings (
        player_id  INTEGER NOT NULL REFERENCES players (id) ON DELETE CASCADE,
        mode       TEXT NOT NULL CHECK (mode IN ('rush', 'r1v1', 'r2v2', 'r3v3', 'r4v4')),
        rating     INTEGER NOT NULL DEFAULT 1000,
        matches    INTEGER NOT NULL DEFAULT 0,
        wins       INTEGER NOT NULL DEFAULT 0,
        losses     INTEGER NOT NULL DEFAULT 0,
        streak     INTEGER NOT NULL DEFAULT 0,
        best       INTEGER NOT NULL DEFAULT 1000,
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        PRIMARY KEY (player_id, mode)
      );
      CREATE INDEX elo_ratings_mode ON elo_ratings (mode, rating DESC);

      -- Kuyruk: oyuncu aynı anda tek kuyrukta (PRIMARY KEY). Rush'ta position, ranked'de party_id dolu.
      CREATE TABLE elo_queue (
        player_id INTEGER PRIMARY KEY REFERENCES players (id) ON DELETE CASCADE,
        mode      TEXT NOT NULL CHECK (mode IN ('rush', 'r1v1', 'r2v2', 'r3v3', 'r4v4')),
        position  TEXT CHECK (position IN ('gk', 'fw')),
        party_id  INTEGER,
        joined_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );

      -- Ranked lobileri: lider kurar, davetliler kabul eder, lider "Eşleşme Ara" der → searching → eşleşince matched → maç bitince closed.
      CREATE TABLE elo_parties (
        id               INTEGER PRIMARY KEY,
        mode             TEXT NOT NULL CHECK (mode IN ('r1v1', 'r2v2', 'r3v3', 'r4v4')),
        leader_player_id INTEGER NOT NULL REFERENCES players (id),
        size             INTEGER NOT NULL CHECK (size BETWEEN 1 AND 4),
        status           TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'searching', 'matched', 'closed')),
        message_id       TEXT,
        searching_since  TEXT,
        created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      CREATE TABLE elo_party_members (
        party_id  INTEGER NOT NULL REFERENCES elo_parties (id) ON DELETE CASCADE,
        player_id INTEGER NOT NULL REFERENCES players (id),
        accepted  INTEGER NOT NULL DEFAULT 0 CHECK (accepted IN (0, 1)),
        PRIMARY KEY (party_id, player_id)
      );

      CREATE TABLE elo_matches (
        id                INTEGER PRIMARY KEY,
        mode              TEXT NOT NULL CHECK (mode IN ('rush', 'r1v1', 'r2v2', 'r3v3', 'r4v4')),
        status            TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reported', 'final', 'cancelled')),
        host_player_id    INTEGER,
        thread_id         TEXT,
        card_message_id   TEXT,
        red_score         INTEGER,
        blue_score        INTEGER,
        reported_by       INTEGER,
        reported_at       TEXT,
        screenshot_path   TEXT,
        report_message_id TEXT,
        winner            TEXT CHECK (winner IN ('red', 'blue')),
        decided_by        TEXT,
        finalized_at      TEXT,
        result_message_id TEXT,
        red_party_id      INTEGER,
        blue_party_id     INTEGER,
        created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      CREATE INDEX elo_matches_status ON elo_matches (status, reported_at);
      CREATE TABLE elo_match_players (
        match_id      INTEGER NOT NULL REFERENCES elo_matches (id) ON DELETE CASCADE,
        player_id     INTEGER NOT NULL REFERENCES players (id),
        team          TEXT NOT NULL CHECK (team IN ('red', 'blue')),
        position      TEXT CHECK (position IN ('gk', 'fw')),
        rating_before INTEGER NOT NULL,
        rating_after  INTEGER,
        vote          TEXT CHECK (vote IN ('confirm', 'dispute')),
        PRIMARY KEY (match_id, player_id)
      );
      CREATE INDEX elo_match_players_player ON elo_match_players (player_id, match_id);

      -- Cezalar (yetkili): puan (rush puanından düşer) ve/veya yasak (tüm kuyruklar).
      CREATE TABLE elo_penalties (
        id         INTEGER PRIMARY KEY,
        player_id  INTEGER NOT NULL REFERENCES players (id),
        points     INTEGER NOT NULL,
        ban_until  TEXT,
        reason     TEXT NOT NULL,
        issued_by  TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      CREATE INDEX elo_penalties_player ON elo_penalties (player_id, ban_until);

      CREATE TABLE elo_season_archive (
        id           INTEGER PRIMARY KEY,
        name         TEXT NOT NULL,
        ratings_json TEXT NOT NULL,
        created_by   TEXT NOT NULL,
        created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
    `,
  },
  {
    id: 28,
    name: "ranked_separate",
    sql: `
      -- Ranked, ELO'dan ayrı bir sistem (kullanıcı kararı 2026-09-21): kendi maç/sonuç/liderlik kanalları ve sabit liderlik mesajı.
      ALTER TABLE guild_settings ADD COLUMN ranked_match_channel_id TEXT;
      ALTER TABLE guild_settings ADD COLUMN ranked_results_channel_id TEXT;
      ALTER TABLE guild_settings ADD COLUMN ranked_leaderboard_channel_id TEXT;
      ALTER TABLE guild_settings ADD COLUMN ranked_leaderboard_message_id TEXT;
      -- Cezalar ve sezon arşivi sisteme bağlı: 'elo' (Rush puanı, kuyruk yasağı) ya da 'ranked' (seçilen mod puanı, lobi yasağı).
      ALTER TABLE elo_penalties ADD COLUMN system TEXT NOT NULL DEFAULT 'elo';
      ALTER TABLE elo_penalties ADD COLUMN mode TEXT;
      ALTER TABLE elo_season_archive ADD COLUMN system TEXT NOT NULL DEFAULT 'elo';
    `,
  },
  {
    id: 29,
    name: "rules_pages",
    sql: `
      -- Kural kartı tek mesaja sığmıyor (Discord 6000 karakter): birden çok sabit mesaj, ID'leri JSON dizi olarak.
      ALTER TABLE guild_settings ADD COLUMN rules_message_ids TEXT;
    `,
  },
  {
    id: 30,
    name: "demo_league",
    sql: `
      -- Demo lig senaryosu (kullanıcı isteği 2026-09-26): gerçek sunucuda izlenen, baştan sona otomatik akan örnek sezon.
      -- Demo'nun oluşturduğu her şey burada işaretlenir; Temizle yalnızca bunları siler (gerçek kayıtlara dokunmaz).
      CREATE TABLE demo_runs (
        guild_id           TEXT PRIMARY KEY,
        status             TEXT NOT NULL CHECK (status IN ('prepared', 'running', 'paused', 'finished')),
        pace_sec           INTEGER NOT NULL DEFAULT 6,
        profile_channel_id TEXT,
        source_role_id     TEXT NOT NULL,
        created_by         TEXT NOT NULL,
        created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      CREATE TABLE demo_players (
        guild_id        TEXT NOT NULL,
        player_id       INTEGER NOT NULL,
        discord_user_id TEXT NOT NULL,
        role_added      INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (guild_id, player_id)
      );
      CREATE TABLE demo_teams (
        guild_id       TEXT NOT NULL,
        application_id INTEGER NOT NULL,
        PRIMARY KEY (guild_id, application_id)
      );
    `,
  },
  {
    id: 31,
    name: "shared_rating_room_password",
    sql: `
      -- ELO ve Ranked puanı ORTAK (kullanıcı kararı 2026-09-26: "eş ilerleyecekler"): oyuncu başına tek satır (mode = 'rush').
      -- Geçişte tüm puanlar arşive alınıp sıfırlanır ("elo ve rankın puanlarını sıfırla şu anlık"); herkes 1000'den başlar.
      INSERT INTO elo_season_archive (name, system, ratings_json, created_by)
        SELECT 'Ortak puana geçiş (2026-09-26)', 'elo',
               json_group_array(json_object('mode', r.mode, 'player_id', r.player_id, 'rating', r.rating, 'matches', r.matches, 'wins', r.wins, 'losses', r.losses)),
               'sistem'
        FROM elo_ratings r WHERE r.matches > 0;
      DELETE FROM elo_ratings;
      -- Maça özel 3 haneli oda şifresi (açık maçlar arasında tekil); oda adı maç numarasından türetilir ("TYL #12").
      ALTER TABLE elo_matches ADD COLUMN room_password TEXT;
    `,
  },
  {
    // 32 = live_kings_rights_messages (PR #6); id çakışmasın diye 33.
    id: 33,
    name: "demo_messages",
    sql: `
      -- Demo sürerken botun kanallara attığı mesajlar ve açtığı konular (kullanıcı isteği 2026-10-03: "demodan sonra
      -- demoyla ilgili mesajları silsin"). Temizle bunları Discord'dan siler; kayıtlar demo kayıtlarıyla birlikte gider.
      CREATE TABLE demo_messages (
        guild_id   TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        is_thread  INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (guild_id, message_id)
      );
    `,
  },
  {
    // 32 = live_kings_rights_messages (PR #6), 33 = demo_messages; kupa sistemi 34.
    id: 34,
    name: "cups",
    sql: `
      -- Kupalar (kullanıcı isteği 2026-10-03): sezon başına UCL / UEL / UKL, ligler bitince oynanır. Takımları ve formatı yetkili
      -- ayarlar: grup sayısı × grup başına takım, grup maçları tek maç / rövanşlı, her gruptan çıkan takım sayısı ve en iyi
      -- (çıkan+1). sıradakilerden kaç takım; toplam 2/4/8/16 → eleme turu (final / yarı / çeyrek / son 16). Eleme rövanşlı, final tek maç.
      -- Maçlar ligdeki gibi oynanır (kaptan bildirimi, saat ayarlama, yetkili onayı): her kupanın arkasında bir leagues satırı
      -- (leagues.cup_id) vardır; kupa maçları matches tablosundadır, kupaya özel bilgi (aşama, grup, eşleşme, ayak, yetkili seçimi)
      -- cup_match_info'da. Kupanın kanalları o lig satırının kanallarıdır (her kupanın kendi kanalları; kullanıcı 2026-10-03).
      CREATE TABLE cups (
        id                      INTEGER PRIMARY KEY,
        guild_id                TEXT NOT NULL,
        season_id               INTEGER NOT NULL REFERENCES seasons (id),
        kind                    TEXT NOT NULL CHECK (kind IN ('ucl', 'uel', 'ukl')),
        status                  TEXT NOT NULL DEFAULT 'setup' CHECK (status IN ('setup', 'group', 'knockout', 'finished')),
        group_count             INTEGER,
        group_size              INTEGER,
        group_legs              INTEGER NOT NULL DEFAULT 1 CHECK (group_legs IN (1, 2)),
        advance_per_group       INTEGER,
        best_extra              INTEGER NOT NULL DEFAULT 0,
        live_groups_message_id  TEXT,                         -- tablo kanalında tek mesaj: tüm grupların tablosu (her sonuçta düzenlenir)
        live_bracket_message_id TEXT,                         -- tablo kanalında tek mesaj: eleme ağacı
        champion_team_id        INTEGER REFERENCES team_applications (id) ON DELETE SET NULL,
        created_by              TEXT NOT NULL,
        started_at              TEXT,
        finished_at             TEXT,
        created_at              TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        updated_at              TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        UNIQUE (season_id, kind)
      );

      -- Kupanın maç motoru olan lig satırı (normal liglerde NULL). Lig listelerinde görünmez; takımlar league_teams'e yazılmaz
      -- (takım aynı sezonda hem ligde hem kupada olabilir), kupa takımları cup_teams'de.
      ALTER TABLE leagues ADD COLUMN cup_id INTEGER REFERENCES cups (id) ON DELETE CASCADE;
      CREATE UNIQUE INDEX leagues_cup ON leagues (cup_id) WHERE cup_id IS NOT NULL;

      -- Kupa takımları. Takım sezonda tek kupada. source_league_id: takımın geldiği lig (ileride lig seviyeleri için);
      -- group_no: kura sonrası grup (1 = A); kura çekilmeden boş.
      CREATE TABLE cup_teams (
        cup_id           INTEGER NOT NULL REFERENCES cups (id) ON DELETE CASCADE,
        season_id        INTEGER NOT NULL REFERENCES seasons (id),
        team_id          INTEGER NOT NULL REFERENCES team_applications (id) ON DELETE CASCADE,
        source_league_id INTEGER REFERENCES leagues (id) ON DELETE SET NULL,
        group_no         INTEGER,
        PRIMARY KEY (cup_id, team_id),
        UNIQUE (season_id, team_id)
      );

      -- Kupa maçının kupaya özel bilgisi. stage: group | r16 | qf | sf | final. Grup maçında group_no (maç günü = matches.round);
      -- elemede tie_no (turdaki eşleşme) + leg. Elemede penaltı yok: eşleşmeyi bitiren maç altın golle biter (berabere bildirilemez).
      -- winner_team_id yalnızca o maç bildirilmeden (0-0) ya da hükmenle eşitlik kalırsa yetkilinin seçtiği turu geçen takım.
      CREATE TABLE cup_match_info (
        match_id INTEGER PRIMARY KEY REFERENCES matches (id) ON DELETE CASCADE,
        cup_id   INTEGER NOT NULL REFERENCES cups (id) ON DELETE CASCADE,
        stage    TEXT NOT NULL CHECK (stage IN ('group', 'r16', 'qf', 'sf', 'final')),
        group_no INTEGER,
        tie_no   INTEGER,
        leg      INTEGER NOT NULL DEFAULT 1 CHECK (leg IN (1, 2)),
        winner_team_id INTEGER REFERENCES team_applications (id)
      );
      CREATE INDEX cup_match_info_cup ON cup_match_info (cup_id, stage);
    `,
  },
  {
    id: 35,
    name: "scrim_channel",
    sql: `
      -- Hazırlık Maçı (kullanıcı isteği 2026-10-05): 4v4 lobi eşleşmesi puansız ve tek kanalda (panel, lobi kartları, maç konuları,
      -- sonuçlar). scrim_message_id: kanaldaki sabit panel mesajı.
      ALTER TABLE guild_settings ADD COLUMN scrim_channel_id TEXT;
      ALTER TABLE guild_settings ADD COLUMN scrim_message_id TEXT;
    `,
  },
  {
    id: 36,
    name: "oyuncu_sifirlama",
    // Uygulanmadan önce veritabanının tam kopyası alınır (data/lig.before-36-<zaman>.sqlite); geri dönüş yalnızca o kopyayla.
    backupBefore: true,
    sql: `
      -- Kullanıcı kararı 2026-10-07/08 ("hepsini sıfırla"): ayrı kayıt adımı kalktı, oyuncu veritabanı baştan kurulur.
      -- Oyuncular ve onlara bağlı her şey silinir: takım başvuruları/kadrolar, lig takımları ve maçları (sonuç, istatistik,
      -- saat ayarlama, itiraz, hak kullanımı cascade), transfer/fesih, kupalar, ELO/Ranked, kimlik talepleri, demo.
      -- Kalanlar: sunucu ayarları (roller, kanallar, paneller), yetkiler, sezonlar ve bitmemiş ligler (kanal ayarlarıyla;
      -- takımsız 'waiting' durumuna döner, Lig Ayarla'dan takımları yeniden seçilir). Bitmiş ligler (arşiv) silinir.
      -- Kayıtlı oyuncu rolü artık "veritabanında" demek (kullanıcı kararı 2026-10-08): sıfırlamadan sonra bot açılışta
      -- rolü veritabanında olmayan herkesten alır (kayit/autorole.ts). Yalnızca silinecek veri varsa iş kuyruğa girer.
      CREATE TABLE maintenance_tasks (
        name       TEXT PRIMARY KEY,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      INSERT INTO maintenance_tasks (name) SELECT 'kayitli_rol_temizle' WHERE EXISTS (SELECT 1 FROM players);
      DELETE FROM cups;
      DELETE FROM matches;
      DELETE FROM league_teams;
      DELETE FROM team_alerts;
      DELETE FROM season_archive;
      DELETE FROM leagues WHERE status = 'finished';
      UPDATE leagues
         SET status = 'waiting', started_at = NULL, next_post_at = NULL, last_posted_round = 0,
             live_standings_message_id = NULL, finished_at = NULL, transfer_open = 0, transfer_message_id = NULL,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
      DELETE FROM transfers;
      DELETE FROM releases;
      DELETE FROM team_members;
      DELETE FROM team_applications;
      DELETE FROM elo_queue;
      DELETE FROM elo_party_members;
      DELETE FROM elo_parties;
      DELETE FROM elo_match_players;
      DELETE FROM elo_matches;
      DELETE FROM elo_penalties;
      DELETE FROM elo_ratings;
      DELETE FROM elo_season_archive;
      DELETE FROM identity_requests;
      DELETE FROM demo_messages;
      DELETE FROM demo_players;
      DELETE FROM demo_teams;
      DELETE FROM demo_runs;
      DELETE FROM players;
    `,
  },
  {
    id: 37,
    name: "hazirlik_arama",
    sql: `
      -- Yeni Hazırlık Maçı (kullanıcı isteği 2026-10-08): lobi yok; takım adını yazan kişi rakip arar, ikinci arayanla eşleşir.
      -- Puan / sonuç yok. Arama ve eşleşme kayıtları oyuncu kaydına bağlı değildir (Discord kullanıcısı + serbest takım adı).
      -- 36 numara kayıt sıfırlama PR'ına ayrıldı; uygulayıcı id kümesine baktığı için sıra dışı uygulanması sorun değil.
      CREATE TABLE scrim_searches (
        id          INTEGER PRIMARY KEY,
        guild_id    TEXT NOT NULL,
        user_id     TEXT NOT NULL,
        team_name   TEXT NOT NULL,
        team_key    TEXT NOT NULL,
        status      TEXT NOT NULL DEFAULT 'searching' CHECK (status IN ('searching', 'matched', 'cancelled', 'expired')),
        message_id  TEXT,
        match_id    INTEGER,
        created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        ended_at    TEXT
      );
      -- Kişi başına ve takım adı başına tek açık arama.
      CREATE UNIQUE INDEX scrim_searches_user_open ON scrim_searches (guild_id, user_id) WHERE status = 'searching';
      CREATE UNIQUE INDEX scrim_searches_team_open ON scrim_searches (guild_id, team_key) WHERE status = 'searching';
      CREATE TABLE scrim_matches (
        id              INTEGER PRIMARY KEY,
        guild_id        TEXT NOT NULL,
        host_search_id  INTEGER NOT NULL REFERENCES scrim_searches (id),
        guest_search_id INTEGER NOT NULL REFERENCES scrim_searches (id),
        password        TEXT NOT NULL,
        status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
        message_id      TEXT,
        thread_id       TEXT,
        created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        closed_at       TEXT,
        closed_by       TEXT
      );
      -- Sohbet kanalı (eşleşme yazıyla duyurulur), TYL HZ rolü (arama başlayınca etiketlenir), yeni panelin mesajı.
      ALTER TABLE guild_settings ADD COLUMN scrim_chat_channel_id TEXT;
      ALTER TABLE guild_settings ADD COLUMN scrim_role_id TEXT;
      ALTER TABLE guild_settings ADD COLUMN hz_panel_message_id TEXT;
    `,
  },
  {
    id: 38,
    name: "turnuva_1v1",
    sql: `
      -- 1v1 turnuva (kullanıcı isteği 2026-10-09): lig gibi yetkili panelinden kurulur, başvuru kanalından oyuncu girer
      -- (veritabanında yoksa isim + ID ile oyuncu kaydı açılır), kura → tek eleme, tek maç. Derece maçlardan hesaplanır
      -- (saklanmaz): şampiyon, finalist, yarı finalde elenenler 3.-4., diğerleri elendiği tur.
      CREATE TABLE tournaments (
        id                 INTEGER PRIMARY KEY,
        guild_id           TEXT NOT NULL,
        season_id          INTEGER REFERENCES seasons (id),
        name               TEXT NOT NULL,
        status             TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'running', 'finished', 'cancelled')),
        apply_channel_id   TEXT,
        fixture_channel_id TEXT,
        match_channel_id   TEXT,
        apply_message_id   TEXT,
        bracket_message_id TEXT,
        total_rounds       INTEGER NOT NULL DEFAULT 0,
        current_round      INTEGER NOT NULL DEFAULT 0,
        champion_player_id INTEGER REFERENCES players (id),
        created_by         TEXT NOT NULL,
        created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        started_at         TEXT,
        finished_at        TEXT
      );
      CREATE TABLE tournament_entries (
        tournament_id INTEGER NOT NULL REFERENCES tournaments (id),
        player_id     INTEGER NOT NULL REFERENCES players (id),
        created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        PRIMARY KEY (tournament_id, player_id)
      );
      CREATE TABLE tournament_matches (
        id                INTEGER PRIMARY KEY,
        tournament_id     INTEGER NOT NULL REFERENCES tournaments (id),
        round             INTEGER NOT NULL,
        slot              INTEGER NOT NULL,
        p1_player_id      INTEGER NOT NULL REFERENCES players (id),
        -- NULL: bay (p1 rakipsiz üst tura çıkar)
        p2_player_id      INTEGER REFERENCES players (id),
        status            TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reported', 'done')),
        p1_score          INTEGER,
        p2_score          INTEGER,
        winner_player_id  INTEGER REFERENCES players (id),
        forfeit           INTEGER NOT NULL DEFAULT 0,
        -- Bildirilen (henüz onaylanmamış) skoru giren oyuncu; onayı diğer oyuncu ya da yetkili verir
        reported_by_player_id INTEGER REFERENCES players (id),
        reported_at       TEXT,
        decided_by        TEXT,
        decided_at        TEXT,
        thread_id         TEXT,
        UNIQUE (tournament_id, round, slot)
      );
      CREATE INDEX tournament_matches_p1 ON tournament_matches (p1_player_id);
      CREATE INDEX tournament_matches_p2 ON tournament_matches (p2_player_id);
      -- Her turun fikstür görsel mesajları (sonuç gelince aynı mesajlar düzenlenir)
      CREATE TABLE tournament_rounds (
        tournament_id INTEGER NOT NULL REFERENCES tournaments (id),
        round         INTEGER NOT NULL,
        message_ids   TEXT NOT NULL DEFAULT '[]',
        PRIMARY KEY (tournament_id, round)
      );
    `,
  },
];

