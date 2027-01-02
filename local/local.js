(() => {
  // 내 폰 저장판: 모든 기록은 이 기기의 IndexedDB에만 저장한다 (서버 없음)
  // 온라인 출석부와 같은 주소(origin)를 쓰므로 localStorage 키가 겹치지 않게 따로 둔다
  const TEAM_KEY = "soccer-local-team";
  const DB_NAME = "soccer-attendance-local";
  const BACKUP_APP = "soccer-attendance-local";
  // 백업 알림 주기 (일). 0 = 알림 끄기. 고른 값은 localStorage에, 기본 1달 (예전 1주·2주 값은 기본으로)
  const REMIND_KEY = "soccer-local-backupremind";
  const SNOOZE_KEY = "soccer-local-backupsnooze";
  const REMIND_CHOICES = [30, 90, 0];
  const REMIND_DEFAULT = 30;
  let remindDays = REMIND_DEFAULT;
  try {
    const v = Number(localStorage.getItem(REMIND_KEY));
    if (localStorage.getItem(REMIND_KEY) !== null && REMIND_CHOICES.includes(v)) remindDays = v;
  } catch (e) { /* 저장 불가 시 기본값 */ }

  // [팀 이름, 주소 뒤 # 링크]
  const TEAMS = [["믿음", "faith"], ["소망", "hope"], ["사랑", "love"]];
  // 삭제한(쓰지 않는) 팀 링크는 null — 첫 번째 사용 중인 팀으로 간다
  const teamFromHash = () => TEAMS.find(([t, h]) => "#" + h === location.hash && isActiveTeam(t))?.[0] || null;

  const GAMES = [1, 2, 3, 4, 5, 6];
  const WD_KO = ["일", "월", "화", "수", "목", "금", "토"];
  const WD_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const MON_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const $ = (id) => document.getElementById(id);

  // ---------- 설정: 언어(고른 적 없으면 폰 언어: 한국어 폰은 한국어, 나머지는 영어)와 화면 모드 ----------
  const LANG_KEY = "soccer-local-lang";
  const THEME_KEY = "soccer-local-theme";
  let lang = "en";
  {
    let saved = null;
    try { saved = localStorage.getItem(LANG_KEY); } catch (e) { /* 저장 불가 시 폰 언어로 */ }
    const phone = String((navigator.languages && navigator.languages[0]) || navigator.language || "").toLowerCase();
    lang = saved === "ko" || saved === "en" ? saved : phone.startsWith("ko") ? "ko" : "en";
  }
  // 한국어/영어 문구 고르기: 소스에는 한국어를 먼저 쓰고 영어를 옆에 둔다
  const L = (ko, en) => (lang === "ko" ? ko : en);
  const wd = (i) => (lang === "ko" ? WD_KO : WD_EN)[i];
  const monthName = (m) => L(`${m + 1}월`, MON_EN[m]); // m: 0~11
  // 기본 팀 이름(영어): 회원 관리에서 바꾼 이름이 있으면 그 이름을 쓴다
  const TEAM_EN = { 믿음: "Faith", 소망: "Hope", 사랑: "Love" };
  // 처음 설치(저장된 기록 없음)는 "팀1" 한 팀만, 회원 없이 시작한다. 팀 초기화도 이 이름으로 되돌린다
  const DEFAULT_TEAM_NAME = "팀1";
  const DEFAULT_TEAM_NAME_EN = "Team 1";
  const FRESH_TEAM_NAMES = () => ({ 믿음: DEFAULT_TEAM_NAME });
  const FRESH_TEAM_ACTIVE = () => ({ 믿음: true, 소망: false, 사랑: false });

  // 포메이션: [포지션, x%, y%] — 위쪽이 상대 골문, 첫 번째는 항상 GK
  const FORMATIONS = {
    "4-4-2": [["GK", 50, 91], ["LB", 14, 72], ["CB", 38, 75], ["CB", 62, 75], ["RB", 86, 72],
              ["LM", 14, 47], ["CM", 38, 51], ["CM", 62, 51], ["RM", 86, 47], ["ST", 37, 22], ["ST", 63, 22]],
    "4-3-3": [["GK", 50, 91], ["LB", 14, 72], ["CB", 38, 75], ["CB", 62, 75], ["RB", 86, 72],
              ["CM", 24, 50], ["CM", 50, 54], ["CM", 76, 50], ["LW", 16, 23], ["ST", 50, 18], ["RW", 84, 23]],
    "4-2-3-1": [["GK", 50, 91], ["LB", 14, 73], ["CB", 38, 76], ["CB", 62, 76], ["RB", 86, 73],
                ["DM", 36, 57], ["DM", 64, 57], ["LW", 15, 36], ["CAM", 50, 38], ["RW", 85, 36], ["ST", 50, 15]],
    "3-5-2": [["GK", 50, 91], ["CB", 24, 74], ["CB", 50, 77], ["CB", 76, 74],
              ["LWB", 11, 49], ["CM", 31, 53], ["CM", 50, 45], ["CM", 69, 53], ["RWB", 89, 49], ["ST", 37, 21], ["ST", 63, 21]],
  };
  const DEFAULT_FORMATION = "4-4-2";

  // ---------- 상태 ----------
  const S = {
    mode: "loading",          // loading | live | offline (저장소를 못 열었을 때)
    team: "믿음",
    members: new Map(),       // id -> {name, active, team, created_at}
    days: new Map(),          // "YYYY-MM-DD" -> {att: {memberId: {g1:true,...}}, lineup: {팀: {g1: {formation, pos: {s0: memberId}}}}}
    lastBackup: null,         // 마지막 백업 시각 (ISO 문자열)
    persisted: null,          // 브라우저가 저장소를 지우지 않도록 보호되는지
    lineupGame: 1,
    pickSlot: null,
    date: ymd(new Date()),
    period: "month",
    rankSort: "rate",         // rate | name
    gsSort: "rate",           // 경기별 출전 정렬: rate | name
    rankOpen: null,           // 통계에서 최근 10경기를 펼친 회원 id
    shownGames: new Map(),    // "date|팀" -> 출석판에 직접 늘려 둔 경기 수
    confirmDeleteDay: null,   // "date|팀": 날짜 기록 삭제 확인 중
    confirmClearGame: null,   // "date|팀|gN": 경기 출전 초기화 확인 중
    teamNames: FRESH_TEAM_NAMES(),   // 팀 구분값 -> 화면에 보이는 팀 이름
    teamActive: FRESH_TEAM_ACTIVE(), // 팀 구분값 -> 사용 중인지 (최소 1팀)
    addingTeam: false,        // 회원 관리에서 새 팀 이름 입력 중
    confirmTeamDel: null,     // 팀 삭제 확인 중인 팀
    confirmTeamPurge: null,   // 팀 회원 전체 삭제 확인 중인 팀
    editTeamName: false,      // 회원 관리에서 팀 이름 고치는 중
    confirmDel: null,
    confirmPurge: null,
    editId: null,
    editDraft: null,
    editTeam: null,
    bulk: false,              // 회원 관리 "여러 명 선택" 모드
    bulkSel: new Set(),       // 선택 모드에서 고른 회원 id
    bulkTeam: null,           // 선택 모드에서 옮길 팀
    unlockDate: null,        // "수정"을 눌러 잠금을 푼 지난 날짜 (날짜를 바꾸면 다시 잠긴다)
    recentShown: 5,           // 상단 "최근 모임"에 보이는 날짜 수 (설정에서 1~7)
    attMode: "game",          // 출석 방식: game = 경기별 출석체크, day = 출석체크(그날 한 칸)
    absentN: 3,             // 포지션 회원 고르기에서 "최근 N번 모임 불참"으로 나누는 N (설정에서 1~5)
    pickOnlyIn: false,        // 포지션 회원 고르기에서 그날 출석체크한 회원만 보기
  };

  function ymd(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  function parseYmd(s) { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); }
  function label(s, short) {
    const d = parseYmd(s);
    return short ? `${d.getMonth() + 1}/${d.getDate()}(${wd(d.getDay())})`
                 : L(`${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 (${wd(d.getDay())})`,
                     `${wd(d.getDay())}, ${MON_EN[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`);
  }
  // 한 달 전 같은 날. 그달에 없는 날(3월 31일 → 2월 31일)이면 그달 마지막 날
  function monthBefore(d) {
    const last = new Date(d.getFullYear(), d.getMonth(), 0).getDate();
    return new Date(d.getFullYear(), d.getMonth() - 1, Math.min(d.getDate(), last));
  }
  function shiftDate(s, n) { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); }

  function attended(date, mid, g) {
    const v = S.days.get(date)?.att?.[mid]?.[`g${g}`];
    return v === true || v === "sub";
  }
  // 출석 값이 "sub"이면 교체로 들어온 경기 (출석으로 센다)
  function isSub(date, mid, g) {
    return S.days.get(date)?.att?.[mid]?.[`g${g}`] === "sub";
  }
  // "출석만": 모임에는 왔지만 경기는 뛰지 않음 (출석으로 세고 출전 경기 수에는 넣지 않는다)
  function isInOnly(date, mid) {
    return S.days.get(date)?.att?.[mid]?.in === true && !GAMES.some((g) => attended(date, mid, g));
  }
  // 지금 고른 팀의 회원만 (명단에서 뺀 회원 포함 여부 선택)
  function teamMembers(includeInactive) {
    return [...S.members.entries()]
      .filter(([, m]) => m.team === S.team && (includeInactive || m.active !== false))
      .sort((a, b) => a[1].name.localeCompare(b[1].name, "ko"));
  }
  function activeMembers() { return teamMembers(false); }
  function nameTakenBy(name, exceptId) {
    for (const [id, m] of S.members) if (id !== exceptId && m.active && m.name === name) return m;
    return null;
  }
  // 용병: 포지션 배치에만 들어가는 자리 채우기용 선수. 회원이 아니라서 출석·요약·통계에는 나오지 않는다.
  // 한 경기에 여러 명 넣을 수 있게 "@g1"~"@g11"로 구분한다 (회원 id에는 @를 쓸 수 없어 겹치지 않는다)
  const GUEST_IDS = Array.from({ length: 11 }, (_, i) => `@g${i + 1}`);
  const isGuest = (id) => GUEST_IDS.includes(id);
  function memberName(id) { if (isGuest(id)) return L("용병", "Guest"); return S.members.get(id)?.name || L("(삭제된 회원)", "(deleted member)"); }
  // 화면에 보이는 팀 이름 (회원 관리에서 바꿀 수 있음). 저장된 이름이 없으면 "믿음팀"/"Faith"처럼 기본값
  // 첫 팀 기본 이름 "팀1"은 영어 화면에서 "Team 1"로 보인다 (저장값은 그대로 "팀1")
  function tn(team) {
    const n = S.teamNames[team];
    if (n === DEFAULT_TEAM_NAME || n === DEFAULT_TEAM_NAME_EN) return L(DEFAULT_TEAM_NAME, DEFAULT_TEAM_NAME_EN);
    return n || L(`${team}팀`, TEAM_EN[team] || team);
  }
  function isActiveTeam(t) { return S.teamActive[t] !== false; }
  function activeTeams() { return TEAMS.filter(([t]) => isActiveTeam(t)); }

  let toastTimer;
  function toast(msg, ms) {
    const t = $("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, ms || 2600);
  }
  // msg는 문자열 또는 문구를 돌려주는 함수 (함수면 언어를 바꿀 때 다시 그린다)
  let noticeMsg = "";
  function showNotice(msg) {
    noticeMsg = msg;
    const text = typeof msg === "function" ? msg() : msg;
    const n = $("notice"); n.textContent = text; n.hidden = !text;
  }

  // ---------- 저장소 (IndexedDB, 못 쓰면 localStorage) ----------
  // 키 "data" 하나에 회원·출석·포지션 전체를 통째로 저장한다. 동호회 한 곳 분량이라 충분히 작다
  let idb = null;
  function openDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error("no_idb")); return; }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore("kv");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error("blocked"));
    });
  }
  // 저장소 연결이 끊겨 있으면(폰이 앱을 오래 재운 뒤 등) 한 번 다시 열고 시도한다
  async function withDb(run) {
    try { return await run(); } catch (e) {
      if (!idb) throw e;
      idb = await openDb();
      return run();
    }
  }
  function kvGet(key) { return withDb(() => kvGetOnce(key)); }
  function kvSet(key, val) { return withDb(() => kvSetOnce(key, val)); }
  function kvGetOnce(key) {
    if (!idb) {
      try {
        const v = localStorage.getItem(`${DB_NAME}:${key}`);
        return Promise.resolve(v ? JSON.parse(v) : undefined);
      } catch (e) { return Promise.reject(e); }
    }
    return new Promise((resolve, reject) => {
      try {
        const r = idb.transaction("kv").objectStore("kv").get(key);
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      } catch (e) { reject(e); }
    });
  }
  function kvSetOnce(key, val) {
    if (!idb) {
      try { localStorage.setItem(`${DB_NAME}:${key}`, JSON.stringify(val)); return Promise.resolve(); }
      catch (e) { return Promise.reject(e); }
    }
    return new Promise((resolve, reject) => {
      try {
        const tx = idb.transaction("kv", "readwrite");
        tx.objectStore("kv").put(val, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error("abort"));
      } catch (e) { reject(e); }
    });
  }

  // ---------- 저장·백업 형식 <-> 메모리 상태 ----------
  function snapshot() {
    const days = {};
    for (const [d, v] of [...S.days].sort((a, b) => a[0].localeCompare(b[0]))) days[d] = v;
    return {
      app: BACKUP_APP,
      version: 1,
      savedAt: new Date().toISOString(),
      members: [...S.members].map(([id, m]) => ({ id, name: m.name, active: m.active !== false, team: m.team, injured: !!m.injured, ...(m.healedOn ? { healedOn: m.healedOn } : {}), created_at: m.created_at || null })),
      teamNames: { ...S.teamNames },
      teamActive: Object.fromEntries(TEAMS.map(([t]) => [t, isActiveTeam(t)])),
      days,
    };
  }

  const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
  const RESERVED_IDS = new Set(["__proto__", "constructor", "prototype"]);
  const MAX_MEMBERS = 2000;
  const MAX_BACKUP_BYTES = 5 * 1024 * 1024;
  const OPP_MAX = 20; // 상대팀 이름 최대 글자 수
  // 포지션 배치의 선수 메모 길이: 영어·숫자 12자, 한글 8자 (한글은 폭이 넓어 1.5자로 센다. 이름 아래 한 줄에 들어가는 길이)
  const MEMO_MAX = 12;
  const memoTidy = (v) => String(v || "").replace(/\s+/g, " ").trim();
  function memoCut(s) {
    let n = 0, out = "";
    for (const ch of s) {
      n += ch.codePointAt(0) > 0x10ff ? 1.5 : 1;
      if (n > MEMO_MAX) break;
      out += ch;
    }
    return out;
  }
  const cleanMemo = (v) => memoCut(memoTidy(v)).trim();

  // 저장소·백업 파일에서 읽은 값을 검사해 메모리 형식으로 바꾼다. 형식이 아니면 null
  function parseData(o) {
    if (!o || typeof o !== "object" || !Array.isArray(o.members) || !o.days || typeof o.days !== "object") return null;
    const teams = new Set(TEAMS.map(([t]) => t));
    const members = new Map();
    for (const m of o.members) {
      // id는 객체 키로도 쓰이므로 형식을 제한한다 ("__proto__" 등으로 Object.prototype이 오염되는 것을 막음)
      if (!m || typeof m.id !== "string" || !SAFE_ID.test(m.id) || RESERVED_IDS.has(m.id)) continue;
      if (typeof m.name !== "string" || !m.name.trim() || !teams.has(m.team)) continue;
      if (members.size >= MAX_MEMBERS) break;
      // 등록일은 날짜로 읽히는 짧은 문자열만 받는다 (아니면 등록일 없음)
      const made = typeof m.created_at === "string" && m.created_at.length <= 40 && !isNaN(Date.parse(m.created_at)) ? m.created_at : null;
      const mem = { name: m.name.trim().slice(0, 40), active: m.active !== false, team: m.team, injured: m.injured === true, created_at: made };
      if (typeof m.healedOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(m.healedOn)) mem.healedOn = m.healedOn;
      members.set(m.id, mem);
    }
    const days = new Map();
    for (const [d, v] of Object.entries(o.days)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !v || typeof v !== "object") continue;
      const day = { att: {}, lineup: {} };
      for (const [mid, gs] of Object.entries(v.att || {})) {
        if (!members.has(mid) || !gs) continue;
        for (const g of GAMES) {
          const v = gs[`g${g}`];
          if (v === true || v === "sub") (day.att[mid] ||= {})[`g${g}`] = v;
        }
        // 출석만: 뛴 경기가 없을 때만 뜻이 있다
        if (gs.in === true && !day.att[mid]) day.att[mid] = { in: true };
      }
      for (const [t, games] of Object.entries(v.lineup || {})) {
        if (!teams.has(t) || !games) continue;
        for (const g of GAMES) {
          const lu = games[`g${g}`];
          if (!lu) continue;
          const out = { pos: {} };
          if (FORMATIONS[lu.formation]) out.formation = lu.formation;
          if (typeof lu.opp === "string" && lu.opp.trim()) out.opp = lu.opp.trim().slice(0, OPP_MAX);
          for (let i = 0; i < 11; i++) {
            const mid = lu.pos?.[`s${i}`];
            if (members.has(mid) || isGuest(mid)) out.pos[`s${i}`] = mid;
          }
          // 선수 메모: 이 경기에 배치된 회원 것만
          for (const mid of Object.values(out.pos)) {
            const memo = typeof lu.memo?.[mid] === "string" ? cleanMemo(lu.memo[mid]) : "";
            if (memo) (out.memo ||= {})[mid] = memo;
          }
          (day.lineup[t] ||= {})[`g${g}`] = out;
        }
      }
      // 경기별 출석체크 화면에서 입력한 팀 표시 (팀 구분값만)
      for (const t of Object.keys(v.byGame || {})) if (teams.has(t) && v.byGame[t] === true) (day.byGame ||= {})[t] = true;
      if (Object.keys(day.att).length || Object.keys(day.lineup).length) days.set(d, day);
    }
    // 팀 이름 (예전 백업 파일에는 없을 수 있다)
    const teamNames = {};
    for (const [t, n] of Object.entries(o.teamNames || {})) {
      if (teams.has(t) && typeof n === "string" && n.trim()) teamNames[t] = n.trim().slice(0, 12);
    }
    // 사용 중인 팀 (예전 백업에는 없으니 모두 사용 중으로)
    const teamActive = Object.fromEntries(TEAMS.map(([t]) => [t, o.teamActive?.[t] !== false]));
    if (!Object.values(teamActive).some(Boolean)) TEAMS.forEach(([t]) => { teamActive[t] = true; });
    return { members, days, teamNames, teamActive };
  }

  function applyData(parsed) {
    S.members = parsed ? parsed.members : new Map();
    S.days = parsed ? parsed.days : new Map();
    S.teamNames = parsed ? parsed.teamNames : FRESH_TEAM_NAMES();
    S.teamActive = parsed ? parsed.teamActive : FRESH_TEAM_ACTIVE();
    S.addingTeam = false;
    S.confirmTeamDel = null;
    S.confirmTeamPurge = null;
    if (!isActiveTeam(S.team)) switchToTeam(activeTeams()[0][0]);
  }

  // 한 팀의 그날 포지션에 실제 내용(넣은 선수나 상대팀)이 있는지. 포메이션만 골라 둔 것은 모임으로 치지 않는다
  function lineupFilled(games) {
    return Object.values(games).some((lu) => lu.opp || Object.keys(lu.pos || {}).length);
  }
  function countData(data) {
    let att = 0;
    for (const d of data.days.values()) for (const gs of Object.values(d.att)) att += Object.keys(gs).length;
    const days = [...data.days.values()].filter((d) => Object.keys(d.att).length || Object.values(d.lineup).some(lineupFilled)).length;
    return { members: data.members.size, days, att };
  }
  const countText = (c) => L(`회원 ${c.members}명 · 모임 ${c.days}일 · 출석 ${c.att}건`,
    `${c.members} member${c.members === 1 ? "" : "s"} · ${c.days} day${c.days === 1 ? "" : "s"} · ${c.att} check-in${c.att === 1 ? "" : "s"}`);

  function dayOf(map, d) {
    if (!map.has(d)) map.set(d, { att: {}, lineup: {} });
    return map.get(d);
  }

  // ---------- 불러오기 ----------
  async function load() {
    try {
      try { idb = await openDb(); } catch (e) { idb = null; }
      const raw = await kvGet("data");
      applyData(parseData(raw));
      seenRev = raw?.rev;
      lastGood = raw ? JSON.stringify(raw) : null;
      try { S.lastBackup = (await kvGet("lastBackup")) || null; } catch (e) { S.lastBackup = null; }
      S.mode = "live";
      showNotice(idb ? "" : () => L("이 브라우저는 IndexedDB를 쓸 수 없어 임시 저장소에 저장합니다. 백업 파일을 자주 저장해 주세요.",
        "This browser can't use IndexedDB, so records are kept in temporary storage. Save a backup file often."));
    } catch (e) {
      S.mode = "offline";
      showNotice(() => L("이 기기의 저장소를 열 수 없습니다. 시크릿(비공개) 창이라면 일반 창에서 열어 주세요.",
        "Can't open this device's storage. If this is a private window, open the app in a normal window."));
    }
    renderAll();
  }

  // 저장에 실패하면 마지막으로 저장된 내용으로 되돌린다
  async function revert() {
    await saveChain; // 뒤이어 맡긴 저장이 있으면 그 결과까지 보고 되돌린다
    let raw;
    // 저장소를 읽지도 못하면 마지막으로 저장에 성공한 내용으로 (화면에만 남아 저장된 것처럼 보이지 않게)
    try { raw = await kvGet("data"); } catch (e) { raw = lastGood ? JSON.parse(lastGood) : null; }
    applyData(parseData(raw));
    seenRev = raw?.rev;
    renderAll();
  }

  // ---------- 저장 (이 폰의 저장소에) ----------
  let saveChain = Promise.resolve();
  let seenRev;          // 이 화면이 마지막으로 읽거나 저장한 내용의 표시 (저장할 때마다 바뀜)
  let lastGood = null;  // 마지막으로 저장에 성공한 내용 (JSON 문자열)
  let saving = 0, saveSeq = 0; // 저장 중인 개수, 지금까지 저장을 맡긴 횟수
  function persistData() {
    // 지금 상태를 바로 떠 두고, 저장은 순서대로 한 번에 하나씩
    const text = JSON.stringify({ ...snapshot(), rev: newId() });
    const data = JSON.parse(text);
    saving++; saveSeq++;
    const p = saveChain.then(() => kvSet("data", data)).then(
      () => { saving--; seenRev = data.rev; lastGood = text; channel?.postMessage("saved"); },
      (e) => { saving--; throw e; });
    saveChain = p.catch(() => {});
    return p;
  }

  // ---------- 앱과 브라우저 등 두 곳에서 함께 열었을 때 ----------
  // 저장은 전체를 통째로 하므로, 다른 창이 저장한 내용을 먼저 읽어 두지 않으면 서로의 기록을 지운다.
  // 다른 창이 저장했다고 알려 오거나 이 화면으로 돌아왔을 때, 저장소 내용이 바뀌었으면 다시 읽는다
  let channel = null;
  try { channel = new BroadcastChannel("soccer-local-sync"); channel.onmessage = () => syncFromStore(); } catch (e) { /* 지원하지 않으면 돌아올 때만 확인 */ }
  async function syncFromStore() {
    if (S.mode !== "live" || saving) return;
    const seq = saveSeq;
    let raw;
    try { raw = await kvGet("data"); } catch (e) { return; }
    if (saving || seq !== saveSeq || !raw || raw.rev === seenRev) return; // 읽는 사이 이 창이 저장했으면 그것이 최신
    const parsed = parseData(raw);
    if (!parsed) return;
    applyData(parsed);
    seenRev = raw.rev;
    lastGood = JSON.stringify(raw);
    renderAll();
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    if (S.mode === "live" && shownToday !== ymd(new Date())) renderAll(); // 켜 둔 채 날짜가 바뀌었으면 "오늘"·잠금 표시를 새로
    syncFromStore();
  });

  function fail(code) { throw new Error(code); }

  function handleErr(e) {
    const msg = String(e?.message || "");
    if (msg.includes("last_team")) {
      toast(L("마지막 남은 팀은 삭제할 수 없습니다.", "You can't delete the last remaining team."));
    } else if (msg.includes("max_teams")) {
      toast(L("팀은 최대 3개까지 만들 수 있습니다.", "You can have up to 3 teams."));
    } else if (msg.includes("duplicate_team_name")) {
      toast(L("다른 팀이 이미 쓰는 이름입니다.", "Another team already uses that name."));
    } else if (msg.includes("duplicate_name")) {
      toast(L("같은 이름의 회원이 이미 명단에 있습니다.", "A member with the same name is already on the roster."));
    } else if (msg.includes("wrong_team")) {
      toast(L("다른 팀 회원은 이 팀 포지션에 넣을 수 없습니다.", "Members of another team can't be placed in this team's lineup."));
    } else if (msg.includes("empty_name")) {
      toast(L("이름을 입력해 주세요.", "Please enter a name."));
    } else if (msg.includes("not_inactive")) {
      toast(L("명단에서 뺀 회원만 완전히 삭제할 수 있습니다.", "Only members removed from the roster can be permanently deleted."));
    } else {
      toast(L("이 폰에 저장하지 못했습니다. 저장 공간이 부족한지 확인해 주세요.", "Couldn't save on this phone. Check that there is enough storage space."));
    }
  }

  // change(): 규칙을 검사한 뒤 메모리 상태를 고친다. 성공하면 저장하고 okMsg를 띄우고 true를 돌려준다
  async function write(change, okMsg, ms) {
    if (S.mode !== "live") { toast(L("저장소를 열지 못해 수정할 수 없습니다.", "Storage couldn't be opened, so changes can't be made.")); return false; }
    let r;
    try { r = change(); } catch (e) { handleErr(e); renderAll(); return false; }
    renderAll();
    try {
      await persistData();
    } catch (e) {
      handleErr(e);
      await revert();
      return false;
    }
    const okText = typeof okMsg === "function" ? okMsg(r) : okMsg;
    if (okText) toast(okText, ms);
    return true;
  }

  // ---------- 규칙 (온라인판 DB 함수와 같은 규칙을 이 폰에서) ----------
  // 빈 칸 정리: 출석이 없는 회원, 포지션이 없는 팀, 아무 기록 없는 날짜를 지운다
  function tidyDay(date) {
    const day = S.days.get(date);
    if (!day) return;
    for (const [mid, gs] of Object.entries(day.att)) if (!Object.keys(gs).length) delete day.att[mid];
    for (const [t, games] of Object.entries(day.lineup)) if (!Object.keys(games).length) delete day.lineup[t];
    // 선수 메모: 그 경기 배치에서 빠진 회원의 메모는 함께 지운다
    for (const games of Object.values(day.lineup)) {
      for (const lu of Object.values(games)) {
        if (!lu.memo) continue;
        const placed = new Set(Object.values(lu.pos || {}));
        for (const mid of Object.keys(lu.memo)) if (!placed.has(mid)) delete lu.memo[mid];
        if (!Object.keys(lu.memo).length) delete lu.memo;
      }
    }
    // 경기별 표시: 그 팀 기록(출석·포지션)이 남지 않으면 함께 지운다
    if (day.byGame) {
      for (const t of Object.keys(day.byGame)) {
        if (!day.lineup[t] && !Object.keys(day.att).some((mid) => S.members.get(mid)?.team === t)) delete day.byGame[t];
      }
      if (!Object.keys(day.byGame).length) delete day.byGame;
    }
    if (!Object.keys(day.att).length && !Object.keys(day.lineup).length) S.days.delete(date);
  }

  // 그날 그 회원의 팀을 '경기별 출석체크로 입력한 날'로 표시한다 (1경기만 체크해도 통계의 경기별 출전에 잡히게)
  function dbMarkByGame(date, mid) {
    const t = S.members.get(mid)?.team;
    const day = S.days.get(date);
    if (t && day) (day.byGame ||= {})[t] = true;
  }

  function slotsOf(day, team, g) {
    return day.lineup[team]?.[`g${g}`]?.pos || {};
  }

  // 출석 체크로 부상 표시를 풀 때, 어느 날짜 체크로 풀었는지 기억해 둔다 (그 체크를 되돌리면 부상 표시도 되돌린다)
  function healInjury(m, date) {
    if (!m.injured) return;
    m.injured = false;
    m.healedOn = date;
  }
  // 이 날짜 체크로 부상이 풀렸는데, 그날 출석이 하나도 남지 않으면 아직 뛰지 않은 것이므로 다시 부상으로
  function restoreInjuryIfUnplayed(m, mid, date) {
    if (m.healedOn !== date) return false;
    const played = (d) => GAMES.some((g) => attended(d, mid, g));
    if (played(date)) return false;
    // 그 뒤 다른 날에 이미 뛰었으면 부상이 아니다. 그날 체크로 풀린 것으로 이어 둔다
    const later = [...S.days.keys()].filter((d) => d > date && played(d)).sort()[0];
    if (later) { m.healedOn = later; return false; }
    m.injured = true;
    delete m.healedOn;
    return true;
  }

  // 출석 해제 시 그 경기 포지션에서도 함께 뺀다. 출석 체크하면 부상 표시를 푼다
  function dbSetAttendance(date, mid, games, on) {
    const m = S.members.get(mid);
    if (!m) fail("no_member");
    if (on) healInjury(m, date);
    const day = dayOf(S.days, date);
    for (const g of games) {
      // 이미 출석(교체 포함)이면 그대로 둔다
      if (on) { const gs = (day.att[mid] ||= {}); gs[`g${g}`] ||= true; delete gs.in; continue; }
      if (day.att[mid]) {
        delete day.att[mid][`g${g}`];
        if (games.length === GAMES.length) delete day.att[mid].in; // 그날 출석을 통째로 끄면 "출석만"도 지운다
      }
      for (const [t] of TEAMS) {
        const pos = slotsOf(day, t, g);
        for (const [s, v] of Object.entries(pos)) if (v === mid) delete pos[s];
      }
    }
    tidyDay(date);
    return !on && restoreInjuryIfUnplayed(m, mid, date);
  }

  function lineupEntry(date, team, g, formation) {
    const lu = ((dayOf(S.days, date).lineup[team] ||= {})[`g${g}`] ||= { pos: {} });
    if (!FORMATIONS[lu.formation]) lu.formation = formation;
    return lu;
  }

  // 포지션에 넣으면 그 경기 출석도 체크하고 부상 표시를 푼다. 한 경기에서 한 회원은 한 자리에만
  // 교체 표시: 출석으로 두고 값만 "sub"(교체) 또는 true(일반)로
  function dbSetSub(date, mid, g, sub) {
    const m = S.members.get(mid);
    if (!m) fail("no_member");
    healInjury(m, date);
    const gs = (dayOf(S.days, date).att[mid] ||= {});
    gs[`g${g}`] = sub ? "sub" : true;
    delete gs.in;
  }
  // 출석만 표시/해제. 켜면 출석체크로 넣어 둔 1경기 출석을 대신한다 (뛴 기록이 있는지는 부르는 쪽에서 먼저 확인).
  // 뛴 것이 아니므로 부상 표시는 풀지 않고, 그날 체크로 풀렸던 부상은 되돌린다
  function dbSetInOnly(date, mid, on) {
    const m = S.members.get(mid);
    if (!m) fail("no_member");
    const day = dayOf(S.days, date);
    if (on) day.att[mid] = { in: true };
    else delete day.att[mid];
    tidyDay(date);
    return restoreInjuryIfUnplayed(m, mid, date);
  }
  function dbPlace(date, team, g, slot, mid, formation) {
    const guest = isGuest(mid);
    if (mid && !guest && S.members.get(mid)?.team !== team) fail("wrong_team");
    const lu = lineupEntry(date, team, g, formation);
    if (guest) {
      lu.pos[`s${slot}`] = mid; // 용병은 출석을 체크하지 않는다
    } else if (mid) {
      healInjury(S.members.get(mid), date);
      const moving = Object.values(lu.pos).includes(mid); // 이 경기 안에서 자리만 옮기면 교체 표시는 그대로
      for (const [s, v] of Object.entries(lu.pos)) if (v === mid) delete lu.pos[s];
      lu.pos[`s${slot}`] = mid;
      const gs = (S.days.get(date).att[mid] ||= {});
      if (!(moving && gs[`g${g}`] === "sub")) gs[`g${g}`] = true;
      delete gs.in;
    } else {
      delete lu.pos[`s${slot}`];
    }
    tidyDay(date);
  }

  function dbSetFormation(date, team, g, f) {
    if (!FORMATIONS[f]) fail("bad_formation");
    lineupEntry(date, team, g, f).formation = f;
  }

  // 상대팀 이름 (선택 입력): 그날 그 팀 그 경기에 붙는다. 비우면 지운다
  function dbSetOpponent(date, team, g, name, formation) {
    const lu = lineupEntry(date, team, g, formation);
    if (name) lu.opp = name;
    else delete lu.opp;
  }

  // 선수 메모 ("PK전담" 등): 그 경기에 배치된 회원에게 붙는다. 자리를 옮기면 따라가고, 비우면 지운다
  function dbSetMemo(date, team, g, mid, memo) {
    const lu = S.days.get(date)?.lineup?.[team]?.[`g${g}`];
    if (!lu || !Object.values(lu.pos).includes(mid)) return;
    if (memo) (lu.memo ||= {})[mid] = memo;
    else if (lu.memo) delete lu.memo[mid];
    tidyDay(date);
  }

  function newId() {
    try { return crypto.randomUUID(); } catch (e) { return `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`; }
  }

  // 명단에 있는 회원끼리는 (팀이 달라도) 이름이 겹치면 안 된다
  function dbAddMembers(team, names) {
    let n = 0;
    for (const raw of names) {
      const name = String(raw).trim().slice(0, 40);
      if (!name || nameTakenBy(name)) continue;
      S.members.set(newId(), { name, active: true, team, created_at: new Date().toISOString() });
      n++;
    }
    return n;
  }

  function dbRename(id, name) {
    const m = S.members.get(id);
    if (!m) fail("no_member");
    if (!name) fail("empty_name");
    if (m.active !== false && nameTakenBy(name, id)) fail("duplicate_name");
    m.name = name;
  }

  // 팀을 옮기면 다른 팀 포지션에 들어가 있던 자리는 모두 뺀다 (출석 기록은 그대로)
  function dbSetTeam(id, team) {
    const m = S.members.get(id);
    if (!m) fail("no_member");
    m.team = team;
    for (const [date, day] of S.days) {
      for (const [t, games] of Object.entries(day.lineup)) {
        if (t === team) continue;
        for (const lu of Object.values(games)) {
          for (const [s, v] of Object.entries(lu.pos || {})) if (v === id) delete lu.pos[s];
        }
      }
      tidyDay(date);
    }
  }

  function dbSetActive(id, active) {
    const m = S.members.get(id);
    if (!m) fail("no_member");
    if (active && nameTakenBy(m.name, id)) fail("duplicate_name");
    m.active = active;
  }

  function dbSetInjured(id, injured) {
    const m = S.members.get(id);
    if (!m) fail("no_member");
    m.injured = injured;
    delete m.healedOn; // 직접 바꾸면 출석 체크와의 연결은 끊는다
  }

  // 완전 삭제: 명단에서 뺀 회원만. 출석·포지션 기록까지 모두 지운다
  function dbPurge(id) {
    const m = S.members.get(id);
    if (!m) fail("no_member");
    if (m.active !== false) fail("not_inactive");
    wipeMembers(new Set([id]));
  }

  // 회원 정보와 그 회원들의 출석·포지션 기록을 모두 지운다
  function wipeMembers(ids) {
    for (const id of ids) S.members.delete(id);
    for (const [date, day] of [...S.days]) {
      for (const id of ids) delete day.att[id];
      for (const games of Object.values(day.lineup)) {
        for (const lu of Object.values(games)) {
          for (const [s, v] of Object.entries(lu.pos || {})) if (ids.has(v)) delete lu.pos[s];
        }
      }
      tidyDay(date);
    }
  }

  // 팀 회원 전체 삭제 (명단에서 뺀 회원 포함). 팀은 남는다. 지운 회원 수를 돌려준다
  function dbPurgeTeamMembers(team) {
    const ids = new Set([...S.members].filter(([, m]) => m.team === team).map(([id]) => id));
    wipeMembers(ids);
    return ids.size;
  }

  // 팀 삭제: 회원·출석·포지션을 모두 지우고 팀을 쉬게 한다 (이름은 기본값으로). 마지막 한 팀은 지울 수 없다
  function dbDeleteTeam(team) {
    if (!isActiveTeam(team) || activeTeams().length <= 1) fail("last_team");
    dbPurgeTeamMembers(team);
    for (const [date, day] of [...S.days]) {
      delete day.lineup[team];
      tidyDay(date);
    }
    S.teamActive[team] = false;
    delete S.teamNames[team];
  }

  // 팀 초기화 (마지막 한 팀일 때): 회원·출석·포지션을 모두 지우고 이름을 "팀1"로. 팀은 그대로 남는다
  const RESET_TEAM_NAME = DEFAULT_TEAM_NAME;
  function dbResetTeam(team) {
    dbPurgeTeamMembers(team);
    for (const [date, day] of [...S.days]) {
      delete day.lineup[team];
      tidyDay(date);
    }
    S.teamNames[team] = RESET_TEAM_NAME;
  }

  // 팀 추가: 쉬고 있는 첫 번째 팀 자리를 새 이름으로 다시 쓴다. 그 팀 구분값을 돌려준다
  function dbAddTeam(name) {
    if (!name) fail("empty_name");
    const free = TEAMS.find(([t]) => !isActiveTeam(t));
    if (!free) fail("max_teams");
    if (activeTeams().some(([t]) => tn(t).toLowerCase() === name.toLowerCase())) fail("duplicate_team_name");
    const t = free[0];
    S.teamActive[t] = true;
    if (name === `${t}팀` || name === TEAM_EN[t]) delete S.teamNames[t]; // 기본 이름이면 언어에 따라 바뀌게 둔다
    else S.teamNames[t] = name;
    return t;
  }

  // 날짜 기록 삭제: 그날 이 팀 회원의 출석과 이 팀 포지션만 지운다
  function dbDeleteTeamDay(date, team) {
    const day = S.days.get(date);
    if (!day) return;
    const gone = Object.keys(day.att).filter((mid) => S.members.get(mid)?.team === team);
    for (const mid of gone) delete day.att[mid];
    delete day.lineup[team];
    if (day.byGame) delete day.byGame[team];
    tidyDay(date);
    for (const mid of gone) restoreInjuryIfUnplayed(S.members.get(mid), mid, date);
  }

  // 날짜 수정: from 날짜의 이 팀 출석과 포지션을 to 날짜로 옮긴다 (to에는 이 팀 기록이 없어야 한다)
  function dbMoveTeamDay(from, to, team) {
    const day = S.days.get(from);
    if (!day) return;
    const target = dayOf(S.days, to);
    for (const [mid, gs] of Object.entries(day.att)) {
      if (S.members.get(mid)?.team !== team) continue;
      target.att[mid] = gs;
      delete day.att[mid];
    }
    if (day.lineup[team]) { target.lineup[team] = day.lineup[team]; delete day.lineup[team]; }
    if (day.byGame?.[team]) { (target.byGame ||= {})[team] = true; delete day.byGame[team]; }
    // 그날 출석으로 부상이 풀린 회원은 풀린 날짜도 함께 옮긴다
    for (const m of S.members.values()) if (m.team === team && m.healedOn === from) m.healedOn = to;
    tidyDay(from);
    tidyDay(to);
  }

  // 한 경기 초기화: 그날 그 경기의 이 팀 출석과 포지션 자리를 지운다 (포메이션은 남긴다). 지운 출석 수를 돌려준다
  function dbClearTeamGame(date, team, g) {
    const day = S.days.get(date);
    if (!day) return 0;
    const gone = [];
    for (const [mid, gs] of Object.entries(day.att)) {
      if (S.members.get(mid)?.team === team && gs[`g${g}`]) { delete gs[`g${g}`]; gone.push(mid); }
    }
    const lu = day.lineup[team]?.[`g${g}`];
    if (lu) lu.pos = {};
    tidyDay(date);
    for (const mid of gone) restoreInjuryIfUnplayed(S.members.get(mid), mid, date);
    return gone.length;
  }

  // 팀 이름: 화면에 보이는 이름만 바꾼다 (기록은 믿음·소망·사랑 구분값으로 남는다)
  function dbRenameTeam(team, name) {
    if (!name) fail("empty_name");
    if (activeTeams().some(([t]) => t !== team && tn(t).toLowerCase() === name.toLowerCase())) fail("duplicate_team_name");
    if (name === `${team}팀` || name === TEAM_EN[team]) delete S.teamNames[team];
    else S.teamNames[team] = name;
  }

  // ---------- 지난 날짜 잠금: 오늘보다 이전 기록은 상단 "수정" 버튼을 눌러야 고칠 수 있다 ----------
  function isPastDate(d) { return d < ymd(new Date()); }
  function pastLocked() { return isPastDate(S.date) && S.unlockDate !== S.date; }
  // 잠겨 있으면 안내하고 true (호출한 곳은 수정을 멈춘다)
  function guardPast() {
    if (!pastLocked()) return false;
    if (shownToday !== ymd(new Date())) renderAll(); // 켜 둔 채 자정이 지났으면 숨어 있던 "수정" 버튼을 먼저 보여 준다
    toast(L("지난 날짜의 기록입니다. 위의 '수정' 버튼을 누른 뒤 고쳐 주세요.", "This is a past date. Tap the 'Edit' button above to make changes."));
    document.querySelectorAll("[data-edit-lock]").forEach((b) => {
      b.classList.remove("nudge");
      void b.offsetWidth; // 애니메이션을 처음부터 다시
      b.classList.add("nudge");
    });
    return true;
  }
  function toggleEditLock() {
    S.unlockDate = pastLocked() ? S.date : null;
    renderEditLock();
    toast(S.unlockDate ? L("지난 기록을 수정할 수 있습니다. 다 고치면 '완료'를 눌러 주세요.", "You can now edit this past record. Tap 'Done' when finished.")
                       : L("지난 기록을 다시 잠갔습니다.", "Past record locked again."));
  }
  function renderEditLock() {
    const past = isPastDate(S.date);
    const locked = pastLocked();
    document.body.classList.toggle("past-locked", locked);
    document.querySelectorAll("[data-edit-lock]").forEach((b) => {
      b.hidden = !past;
      b.setAttribute("aria-pressed", !locked);
      b.classList.toggle("open", !locked);
      const icon = locked
        ? '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>'
        : '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-1.9"/></svg>';
      b.innerHTML = `${icon}<span>${locked ? L("수정", "Edit") : L("완료", "Done")}</span>`;
      b.title = locked ? L("지난 날짜 기록 수정하기", "Edit this past record") : L("수정을 마치고 다시 잠그기", "Finish and lock again");
    });
  }

  // ---------- 출석 ----------
  function setGames(mid, games, on) {
    if (guardPast()) return Promise.resolve(false);
    const date = S.date;
    const fromLineup = !on && games.some((g) => lineupOf(date, g).slots.includes(mid));
    const healed = on && isInjured(mid);
    const base = fromLineup ? L(`${memberName(mid)} 님을 포지션에서도 뺐습니다.`, `${memberName(mid)} was also removed from the lineup.`)
      : healed ? L(`${memberName(mid)} 님의 부상 표시를 풀었습니다.`, `${memberName(mid)} is no longer marked injured.`) : null;
    // 해제로 부상 표시가 되돌아오면 그 안내를 보여 준다 (dbSetAttendance가 true를 돌려줌)
    const msg = (reinjured) => reinjured
      ? L(`${memberName(mid)} 님은 아직 경기에 나오지 않아 다시 부상으로 표시했습니다.`, `${memberName(mid)} hasn't played yet, so they're marked injured again.`)
      : base;
    const byGame = on && S.attMode !== "day";
    return write(() => {
      const r = dbSetAttendance(date, mid, games, on);
      if (byGame) dbMarkByGame(date, mid);
      return r;
    }, msg);
  }

  // 실제로 뛴 기록인지: 출석체크는 1경기 칸 하나에 기록되므로, 포지션·교체 없이 1경기 하나뿐이면 "출석만"으로 바꿀 수 있다
  function hasPlayRecord(date, mid) {
    const played = GAMES.filter((g) => attended(date, mid, g));
    if (!played.length) return false;
    if (played.length > 1 || played[0] !== 1 || isSub(date, mid, 1)) return true;
    return Object.values(S.days.get(date).lineup).some((games) => Object.values(games).some((lu) => Object.values(lu.pos || {}).includes(mid)));
  }
  // 경기별 출석체크의 "출석만" 버튼: 표시/해제. 뛴 기록이 있으면 지우지 않고 안내만 한다
  function toggleInOnly(mid) {
    if (guardPast()) return;
    const date = S.date, name = memberName(mid);
    if (hasPlayRecord(date, mid)) {
      toast(L(`${name} 님은 뛴 기록이 있습니다. '출석만'으로 바꾸려면 동그라미를 먼저 해제해 주세요.`,
        `${name} has games recorded. Uncheck the circles first to mark them as attended only.`));
      return;
    }
    const on = !isInOnly(date, mid);
    write(() => dbSetInOnly(date, mid, on), (reinjured) => reinjured
      ? L(`${name} 님은 아직 경기에 나오지 않아 다시 부상으로 표시했습니다.`, `${name} hasn't played yet, so they're marked injured again.`) : null);
  }

  function isInjured(id) {
    return !!S.members.get(id)?.injured;
  }

  function toggleInjured(id) {
    const on = !isInjured(id);
    write(() => dbSetInjured(id, on),
      on ? L(`${memberName(id)} 님을 부상으로 표시했습니다.`, `${memberName(id)} marked as injured.`)
         : L(`${memberName(id)} 님의 부상 표시를 풀었습니다.`, `${memberName(id)} is no longer marked injured.`));
  }

  // 출석 칸 누르기: 한 번 = 출석/해제 (바로 반영), 길게 누르기 = 교체 표시 켜기/끄기 (빈 칸이면 교체로 출석)
  const LONG_PRESS_MS = 500;
  const SUB_HINT_KEY = "soccer-local-subhint";
  function toggleCell(mid, g) {
    const on = !attended(S.date, mid, g);
    const done = setGames(mid, [g], on);
    // 처음 한 번만: 길게 누르면 교체로 표시된다는 안내
    let seen = true;
    try { seen = localStorage.getItem(SUB_HINT_KEY) === "1"; } catch (e) { /* 저장 불가 시 안내 생략 */ }
    if (on && !seen) {
      try { localStorage.setItem(SUB_HINT_KEY, "1"); } catch (e) { /* 무시 */ }
      Promise.resolve(done).then((ok) => { if (ok !== false) toast(L("팁: 칸을 길게 누르면 교체로 표시됩니다.", "Tip: press and hold a cell to mark a sub.")); });
    }
    return done;
  }
  // 누르기(onTap)와 길게 누르기(onHold)를 붙인다. 길게 눌렀으면 손을 뗄 때 오는 클릭은 무시한다
  function bindPress(b, onTap, onHold) {
    let timer = null, start = null, held = false;
    const cancel = () => { clearTimeout(timer); timer = null; };
    b.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      held = false;
      start = [e.clientX, e.clientY];
      cancel();
      timer = setTimeout(() => {
        timer = null;
        held = true;
        try { navigator.vibrate?.(20); } catch (err) { /* 진동 없음 */ }
        onHold();
      }, LONG_PRESS_MS);
    });
    // 손가락이 움직이면 (화면 스크롤) 길게 누르기 취소
    b.addEventListener("pointermove", (e) => {
      if (timer && start && Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 10) cancel();
    });
    ["pointerup", "pointerleave", "pointercancel"].forEach((ev) => b.addEventListener(ev, cancel));
    b.addEventListener("contextmenu", (e) => e.preventDefault());
    b.addEventListener("click", (e) => {
      if (held) { held = false; e.preventDefault(); return; }
      onTap();
    });
  }
  // 출석 칸: 누르면 출석/해제, 길게 누르면 교체
  function bindCellPress(b, mid, g) {
    bindPress(b, () => toggleCell(mid, g), () => {
      try { localStorage.setItem(SUB_HINT_KEY, "1"); } catch (err) { /* 무시 */ }
      setSub(mid, g, !isSub(S.date, mid, g));
    });
  }
  function setSub(mid, g, sub, slots = []) {
    if (guardPast()) return Promise.resolve(false);
    const date = S.date;
    const done = write(() => {
      dbSetSub(date, mid, g, sub);
      dbMarkByGame(date, mid); // 교체는 경기별 출석체크에서만 쓴다
      for (const [t, s] of slots) {
        const lu = S.days.get(date)?.lineup?.[t]?.[`g${g}`];
        if (lu && !lu.pos[s]) lu.pos[s] = mid;
      }
    });
    // 첫 누름의 "포지션에서도 뺐습니다" 안내는 자리를 되돌렸으니 지운다 (저장이 늦게 끝나 늦게 뜬 경우까지)
    if (slots.length) { $("toast").hidden = true; done.then(() => { $("toast").hidden = true; }); }
    return done;
  }

  // ---------- 포지션 배치 ----------
  function lineupOf(date, g) {
    const t = S.team;
    const base = S.days.get(date)?.lineup?.[t]?.[`g${g}`] || {};
    let formation = base.formation;
    if (!FORMATIONS[formation]) formation = DEFAULT_FORMATION;
    const slots = FORMATIONS[formation].map((_, i) => {
      const v = base.pos?.[`s${i}`];
      return v && (isGuest(v) || S.members.get(v)?.team === t) ? v : null;
    });
    return { formation, slots, opp: base.opp || "", memo: base.memo || {} };
  }

  // ---------- 선수 메모 (배치한 선수를 길게 눌러 넣는다) ----------
  let memoFor = null; // 메모 창을 연 대상 {date, team, g, mid}
  function openMemo(mid, pos) {
    if (guardPast()) return;
    memoFor = { date: S.date, team: S.team, g: S.lineupGame, mid };
    $("memoTitle").textContent = L(`${memberName(mid)} (${pos}) 메모`, `Note for ${memberName(mid)} (${pos})`);
    $("memoInput").maxLength = MEMO_MAX;
    $("memoInput").value = lineupOf(S.date, S.lineupGame).memo[mid] || "";
    $("memoModal").hidden = false;
    document.body.classList.add("modal-open");
    // 누르고 있는 동안 포커스를 주면 휴대폰 자판이 안 뜰 수 있어 손을 뗀 뒤에 준다
    const focus = () => {
      window.removeEventListener("pointerup", focus, true);
      window.removeEventListener("pointercancel", focus, true);
      setTimeout(() => { if (!$("memoModal").hidden) { $("memoInput").focus(); $("memoInput").select(); } }, 0);
    };
    window.addEventListener("pointerup", focus, true);
    window.addEventListener("pointercancel", focus, true);
  }
  function closeMemo() {
    memoFor = null;
    $("memoInput").blur();
    $("memoModal").hidden = true;
    document.body.classList.remove("modal-open");
  }
  function saveMemo() {
    if (!memoFor) return;
    const { date, team, g, mid } = memoFor;
    const raw = memoTidy($("memoInput").value);
    const memo = cleanMemo(raw);
    // 한글 조합 중에는 입력 칸에서 자르지 않으므로, 저장하며 줄었으면 알려 준다
    const cut = memo !== raw ? L(`길어서 "${memo}"까지만 저장했습니다.`, `Too long. Saved as "${memo}".`) : null;
    const before = S.days.get(date)?.lineup?.[team]?.[`g${g}`]?.memo?.[mid] || "";
    closeMemo();
    if (memo !== before) write(() => dbSetMemo(date, team, g, mid, memo), memo ? cut : L("메모를 지웠습니다.", "Note removed."));
    else if (cut) toast(cut);
  }

  function setOpponent(raw) {
    const name = String(raw || "").trim().slice(0, OPP_MAX);
    const date = S.date, g = S.lineupGame, t = S.team;
    const lu = lineupOf(date, g);
    if (name === lu.opp) return;
    if (guardPast()) { renderLineup(); return; } // 입력한 글자를 원래대로 되돌린다
    write(() => dbSetOpponent(date, t, g, name, lu.formation),
      name ? L(`${g}경기 상대팀: ${name}`, `Game ${g} opponent: ${name}`) : L(`${g}경기 상대팀을 지웠습니다.`, `Cleared game ${g} opponent.`));
  }

  function placeMember(slotIdx, mid) {
    if (guardPast()) return;
    const date = S.date, g = S.lineupGame, t = S.team;
    const lu = lineupOf(date, g);
    const pos = FORMATIONS[lu.formation][slotIdx][0];
    // 사람을 넣을 때는 안내 없이 바로 반영한다 (자리를 비울 때만 안내)
    const msg = mid ? null
                    : L(`${pos} 자리를 비웠습니다. 출석은 출석판에서 해제할 수 있습니다.`,
                        `${pos} cleared. Attendance can be unchecked on the attendance board.`);
    // 다 채워도 시트를 닫지 않는다 (닫히면 휴대폰에서 화면이 맨 위로 돌아감) — 닫기는 "닫기" 버튼으로
    S.pickSlot = mid ? nextEmptySlot(lu.slots, slotIdx, mid) ?? slotIdx : slotIdx;
    write(() => dbPlace(date, t, g, slotIdx, mid || null, lu.formation), msg);
  }

  function nextEmptySlot(slots, from, mid) {
    const after = slots.map((v, i) => (i === from ? mid : v));
    for (let k = 1; k <= after.length; k++) {
      const i = (from + k) % after.length;
      if (!after[i]) return i;
    }
    return null;
  }

  // 그 경기에서 이 회원이 맡은 포지션 이름 (출석판 동그라미에 표시), 없으면 null
  function posLabel(date, mid, g) {
    const lu = lineupOf(date, g);
    const i = lu.slots.indexOf(mid);
    return i < 0 ? null : FORMATIONS[lu.formation][i][0];
  }

  // 포지션 구분 (색상용): 골키퍼 · 수비(…B) · 공격(ST·LW·RW) · 나머지는 미드필더
  function posRole(pos) {
    if (pos === "GK") return "gk";
    if (/B$/.test(pos)) return "def";
    if (/^(ST|LW|RW|CF)$/.test(pos)) return "fwd";
    return "mid";
  }

  function setFormation(f) {
    if (guardPast()) { renderLineup(); return; } // 고르던 포메이션을 원래대로 되돌린다
    const date = S.date, g = S.lineupGame, t = S.team;
    write(() => dbSetFormation(date, t, g, f));
  }

  // ---------- 포지션 배치를 그림(PNG)으로 저장 ----------
  // 그림(포지션·출석)에 쓰는 글꼴
  const BODY = '"IBM Plex Sans KR", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif';
  // 한 줄에 들어가는 가장 큰 글자 크기 (min까지만 줄인다). 고른 크기로 c.font를 맞춰 둔다
  function fitFont(c, text, maxW, max, min) {
    let size = max;
    c.font = `700 ${size}px ${BODY}`;
    while (size > min && c.measureText(text).width > maxW) { size -= 2; c.font = `700 ${size}px ${BODY}`; }
    return size;
  }
  // 현재 c.font 기준으로 maxW에 맞게 줄을 나눈다 (띄어쓰기에서 먼저, 안 되면 글자 단위로)
  function wrapText(c, text, maxW) {
    const lines = [];
    let line = "";
    for (const word of text.split(/(\s+)/)) {
      if (c.measureText(line + word).width <= maxW) { line += word; continue; }
      if (line.trim()) { lines.push(line.trim()); line = ""; }
      for (const ch of word.trimStart()) {
        if (c.measureText(line + ch).width > maxW && line) { lines.push(line); line = ""; }
        line += ch;
      }
    }
    if (line.trim()) lines.push(line.trim());
    return lines;
  }
  async function loadImgFonts() {
    try { await Promise.all([document.fonts.load(`500 30px ${BODY}`), document.fonts.load(`700 30px ${BODY}`)]); } catch (e) { /* 기본 글꼴로 그린다 */ }
  }

  async function drawLineupImage() {
    const g = S.lineupGame;
    const { formation, slots, memo } = lineupOf(S.date, g);
    const spots = FORMATIONS[formation];

    const W = 1080, PAD = 22, TW = W - PAD * 2;
    const cv = document.createElement("canvas");
    const c = cv.getContext("2d");
    await loadImgFonts();

    // 제목: "팀 · 1경기  VS 상대팀"을 한 줄에 (VS는 빨강). 한 줄에 안 들어가면
    // 상대팀만 다음 줄로 내리고, 그래도 넘치면 두 줄까지 나눈다
    const opp = lineupOf(S.date, g).opp;
    const title = `${tn(S.team)} · ${L(`${g}경기`, `Game ${g}`)}`;
    const VS = "  VS ";
    let tSize = fitFont(c, title, TW, 76, 48);
    let oneLine = !opp;
    let oSize = tSize, oppLines = [];
    if (opp) {
      // 상대팀(VS 포함)은 우리 팀보다 작게: 제목 크기의 75%
      const small = (s) => Math.round(s * 0.75);
      const lineW = (s) => {
        c.font = `700 ${s}px ${BODY}`;
        const w = c.measureText(title).width;
        c.font = `700 ${small(s)}px ${BODY}`;
        return w + c.measureText(VS + opp).width;
      };
      let s = 76;
      while (s > 56 && lineW(s) > TW) s -= 2;
      if (lineW(s) <= TW) {
        oneLine = true;
        tSize = s;
        oSize = small(s);
      } else {
        oSize = fitFont(c, "VS " + opp, TW, 54, 42);
        c.font = `700 ${oSize}px ${BODY}`;
        oppLines = wrapText(c, opp, TW - c.measureText("VS ").width).slice(0, 2);
      }
    }
    // 맨 위에 날짜·포메이션, 그 아래에 팀·경기 (상대팀)
    const metaY = 64;
    const tY = metaY + 24 + tSize;
    const oY = tY + 16 + oSize;
    const HEAD = (oneLine ? tY : oY + (oppLines.length - 1) * (oSize + 10)) + 40;

    const PW = W - PAD * 2, PH = Math.round(PW * 100 / 68);
    const H = HEAD + PH + PAD + 50;
    // 폰 사진 앱에서 아래 메뉴에 가리지 않게: 그림 내용은 전체 높이의 80%,
    // 나머지는 위아래에 반씩 검정 여백
    const FULL_H = Math.round(H / 0.8);
    const OFF_Y = Math.round((FULL_H - H) / 2);
    cv.width = W;
    cv.height = FULL_H;
    c.fillStyle = "#000000";
    c.fillRect(0, 0, W, FULL_H);
    c.translate(0, OFF_Y);

    const round = (x, y, w, h, r) => { c.beginPath(); c.roundRect(x, y, w, h, r); };

    // 배경과 제목
    c.fillStyle = "#0f1f15";
    c.fillRect(0, 0, W, H);
    c.fillStyle = "#ffffff";
    c.textBaseline = "alphabetic";
    c.font = `700 ${tSize}px ${BODY}`;
    c.fillText(title, PAD, tY, TW);
    const OPP_COLOR = "#ffb066"; // 상대팀 이름: 우리 팀(흰색)과 헷갈리지 않게 주황
    if (opp && oneLine) {
      // 경기 바로 옆에 빨간 "VS" + 상대팀
      let x = PAD + c.measureText(title).width;
      c.font = `700 ${oSize}px ${BODY}`;
      c.fillStyle = "#ff5a4e";
      c.fillText(VS, x, tY);
      x += c.measureText(VS).width;
      c.fillStyle = OPP_COLOR;
      c.fillText(opp, x, tY, W - PAD - x);
    } else if (opp) {
      // 다음 줄 왼쪽부터: 첫 줄 앞에 빨간 "VS"
      c.font = `700 ${oSize}px ${BODY}`;
      const vsW = c.measureText("VS ").width;
      oppLines.forEach((t, n) => {
        const y = oY + n * (oSize + 10);
        if (n === 0) {
          c.fillStyle = "#ff5a4e";
          c.fillText("VS ", PAD, y);
        }
        c.fillStyle = OPP_COLOR;
        c.fillText(t, PAD + vsW, y, TW - vsW);
      });
    }
    c.font = `500 32px ${BODY}`;
    c.fillStyle = "#b9d7c2";
    c.fillText(`${label(S.date)}  ·  ${formation}`, PAD, metaY, TW);

    // 구장: 잔디 줄무늬와 라인
    const X = PAD, Y = HEAD;
    round(X, Y, PW, PH, 22);
    c.save();
    c.clip();
    for (let i = 0; i < 10; i++) {
      c.fillStyle = i % 2 ? "#2a7d43" : "#2f8a4a";
      c.fillRect(X, Y + (PH / 10) * i, PW, PH / 10 + 1);
    }
    c.strokeStyle = "rgba(255,255,255,.7)";
    c.lineWidth = 4;
    const line = (x1, y1, x2, y2) => { c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); };
    line(X, Y + PH / 2, X + PW, Y + PH / 2);
    c.beginPath();
    c.arc(X + PW / 2, Y + PH / 2, PW * 0.135, 0, Math.PI * 2);
    c.stroke();
    c.strokeRect(X + PW * 0.2, Y - 2, PW * 0.6, PH * 0.16);
    c.strokeRect(X + PW * 0.37, Y - 2, PW * 0.26, PH * 0.06);
    c.strokeRect(X + PW * 0.2, Y + PH * 0.84 + 2, PW * 0.6, PH * 0.16);
    c.strokeRect(X + PW * 0.37, Y + PH * 0.94 + 2, PW * 0.26, PH * 0.06);
    c.restore();
    round(X, Y, PW, PH, 22);
    c.lineWidth = 5;
    c.stroke();

    // 맨 앞 줄(공격수)과 그다음 줄 사이에 반투명 "N경기".
    // 맨 앞 줄은 가장 위 선수에서 8% 안쪽에 있는 선수들 (4-3-3의 윙어 포함)
    {
      const ys = spots.slice(1).map(([, , py]) => py);
      const top = Math.min(...ys);
      const front = Math.max(...ys.filter((y) => y - top <= 8));
      const next = Math.min(...ys.filter((y) => y - top > 8));
      const y1 = Y + (PH * front) / 100 + 62 + 68; // 앞 줄 이름표 아래
      const y2 = Y + (PH * next) / 100 - 62;        // 다음 줄 동그라미 위
      c.save();
      c.globalAlpha = 0.5;
      c.fillStyle = "#ffffff";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.font = `800 ${Math.max(60, Math.min(120, Math.round((y2 - y1) * 0.7)))}px ${BODY}`;
      c.fillText(L(`${g}경기`, `Game ${g}`), X + PW / 2, (y1 + y2) / 2, PW - 80);
      c.restore();
    }

    // 선수 (설정의 포지션 색상이 컬러면 화면과 같은 색으로)
    const colored = posColorMode() === "color";
    const css = getComputedStyle(document.documentElement);
    const roleColor = (role) => css.getPropertyValue(`--pos-${role}`).trim();
    const darkText = { gk: "#2b2100", def: css.getPropertyValue("--pos-def-fg").trim() || "#17320a" };
    c.textAlign = "center";
    spots.forEach(([pos, px, py], i) => {
      const mid = slots[i];
      const note = mid ? memo[mid] : "";
      const MEMO_H = 46;
      // 메모가 있으면 그만큼 위로 올려 아래 선수와 겹치지 않게 (골키퍼는 메모를 옆에 두므로 그대로)
      const cx = X + (PW * px) / 100, cy = Y + (PH * py) / 100 - (note && i !== 0 ? MEMO_H : 0);
      const role = posRole(pos);
      const R = 62;
      c.beginPath();
      c.arc(cx, cy, R, 0, Math.PI * 2);
      if (mid && colored) {
        c.fillStyle = roleColor(role);
        c.fill();
        c.strokeStyle = "#ffffff";
        c.lineWidth = 4;
        c.stroke();
        c.fillStyle = darkText[role] || "#ffffff";
      } else if (mid) {
        c.fillStyle = i === 0 ? "#ffd23f" : "#ffffff";
        c.fill();
        c.fillStyle = i === 0 ? "#2b2100" : "#174f2b";
      } else if (colored) {
        c.save();
        c.globalAlpha = 0.38;
        c.fillStyle = roleColor(role);
        c.fill();
        c.restore();
        c.setLineDash([10, 8]);
        c.strokeStyle = roleColor(role);
        c.lineWidth = 4;
        c.stroke();
        c.setLineDash([]);
        c.fillStyle = "#ffffff";
      } else {
        c.fillStyle = "rgba(0,0,0,.22)";
        c.fill();
        c.setLineDash([10, 8]);
        c.strokeStyle = "rgba(255,255,255,.85)";
        c.lineWidth = 3;
        c.stroke();
        c.setLineDash([]);
        c.fillStyle = "#ffffff";
      }
      c.font = `700 ${pos.length > 2 ? 30 : 36}px ${BODY}`;
      c.textBaseline = "middle";
      c.fillText(pos, cx, cy + 1);

      const name = mid ? memberName(mid) : "-";
      c.font = `700 42px ${BODY}`;
      const tw = Math.min(c.measureText(name).width, 250);
      const bw = tw + 34, bh = 60, by = cy + R + 8;
      round(cx - bw / 2, by, bw, bh, 10);
      c.fillStyle = mid ? "rgba(0,0,0,.72)" : "rgba(0,0,0,0)";
      c.fill();
      c.fillStyle = isGuest(mid) ? "#a9d4ff" : mid ? "#ffffff" : "rgba(255,255,255,.7)";
      c.fillText(name, cx, by + bh / 2 + 2, 250);

      // 선수 메모: 이름 아래 작게 (골키퍼는 아래에 자리가 없어 동그라미 오른쪽에)
      if (note) {
        c.font = `700 32px ${BODY}`;
        const mw = c.measureText(note).width + 22, mh = MEMO_H - 4;
        const mx = i === 0 ? cx + R + 12 : cx - mw / 2;
        const my = i === 0 ? cy - mh / 2 : by + bh + 4;
        round(mx, my, mw, mh, 8);
        c.fillStyle = "rgba(0,0,0,.72)";
        c.fill();
        c.fillStyle = "#ffe08a";
        c.fillText(note, mx + mw / 2, my + mh / 2 + 2);
      }
    });

    // 바닥 글씨
    c.textAlign = "right";
    c.textBaseline = "alphabetic";
    c.font = `500 24px ${BODY}`;
    c.fillStyle = "#6f8f78";
    c.fillText("Best Line-up", W - PAD, H - 30);

    return new Promise((resolve) => cv.toBlob(resolve, "image/png"));
  }

  // 출석판 그림: 회원별 줄에 출석판에 보이는 경기만큼 동그라미 (포지션이 있으면 포지션 이름)
  async function drawAttendanceImage() {
    const all = activeMembers();
    // 출석체크 방식이면 "출석" 한 칸만 (경기별이면 보이는 경기만큼)
    const dayMode = S.attMode === "day";
    const games = dayMode ? [0] : visibleGames();
    const isOn = (id, g) => (dayMode ? attendedDay(S.date, id) : attended(S.date, id, g));
    const subAt = (id, g) => !dayMode && isSub(S.date, id, g);
    const posAt = (id, g) => (dayMode ? null : posLabel(S.date, id, g)); // 출석체크 그림은 늘 축구공(체크)
    const present = all.filter(([id]) => attendedDay(S.date, id)).length;
    // 경기별 그림에서 "출석자만"을 고르면 보이는 경기 중 하나라도 체크(교체 포함)됐거나 출석만 한 회원만
    const list = !dayMode && attImgOnlyIn ? all.filter(([id]) => isInOnly(S.date, id) || games.some((g) => isOn(id, g))) : all;

    const W = 1080, PAD = 22, HEAD = 190, TH = 70, FOOT = 70, GAP = 24;
    // 출석체크 방식은 칸이 하나라 여백이 많다: 회원이 많으면 두 줄(왼쪽·오른쪽)로 나눠 글씨를 키운다
    const BLOCKS = dayMode && list.length >= 6 ? 2 : 1;
    const ROW = BLOCKS > 1 ? 74 : 66;
    const NAME_FONT = BLOCKS > 1 ? 38 : 32;
    const perBlock = Math.ceil(list.length / BLOCKS);
    const H = HEAD + TH + ROW * perBlock + FOOT;
    const BW = (W - PAD * 2 - GAP * (BLOCKS - 1)) / BLOCKS;
    const blockX = (b) => PAD + (BW + GAP) * b;
    const NAME_W = BLOCKS > 1 ? BW - 120 : 330;
    const colW = (BW - NAME_W) / games.length;
    const cv = document.createElement("canvas");
    cv.width = W;
    cv.height = H;
    const c = cv.getContext("2d");
    await loadImgFonts();

    const colored = posColorMode() === "color";
    const css = getComputedStyle(document.documentElement);
    const roleColor = (role) => css.getPropertyValue(`--pos-${role}`).trim();
    const darkText = { gk: "#2b2100", def: css.getPropertyValue("--pos-def-fg").trim() || "#17320a" };

    // 배경과 제목
    c.fillStyle = "#0f1f15";
    c.fillRect(0, 0, W, H);
    c.fillStyle = "#ffffff";
    c.textBaseline = "alphabetic";
    const title = `${tn(S.team)} · ${L("출석", "Attendance")}`;
    fitFont(c, title, W - PAD * 2, 60, 40);
    c.fillText(title, PAD, 92, W - PAD * 2);
    c.font = `500 32px ${BODY}`;
    c.fillStyle = "#b9d7c2";
    c.fillText(`${label(S.date)}  ·  ${L(`출석 ${present}명 / ${all.length}명`, `Present ${present} / ${all.length}`)}`, PAD, 146, W - PAD * 2);

    // 머리줄: 이름, 경기별 인원
    const colX = (bx, i) => bx + NAME_W + colW * i + colW / 2;
    for (let b = 0; b < BLOCKS; b++) {
      const bx = blockX(b);
      c.fillStyle = "#1b3a26";
      c.beginPath();
      c.roundRect(bx, HEAD, BW, TH, 14);
      c.fill();
      c.textBaseline = "middle";
      c.fillStyle = "#ffffff";
      c.textAlign = "left";
      c.font = `700 30px ${BODY}`;
      c.fillText(L("이름", "Name"), bx + 22, HEAD + TH / 2);
      c.textAlign = "center";
      games.forEach((g, i) => {
        const n = list.filter(([id]) => isOn(id, g)).length;
        c.font = `700 28px ${BODY}`;
        c.fillStyle = "#ffffff";
        // 두 줄로 나누면 인원은 위 제목줄에 있으니 "출석"만
        if (BLOCKS > 1) { c.fillText(L("출석", "In"), colX(bx, i), HEAD + TH / 2); return; }
        c.fillText(dayMode ? L("출석", "In") : L(`${g}경기`, `G${g}`), colX(bx, i), HEAD + TH / 2 - 11);
        c.font = `500 22px ${BODY}`;
        c.fillStyle = "#b9d7c2";
        c.fillText(L(`${n}명`, `${n}`), colX(bx, i), HEAD + TH / 2 + 18);
      });
    }

    // 회원 줄 (두 줄이면 앞 절반은 왼쪽, 나머지는 오른쪽)
    const R = Math.min(BLOCKS > 1 ? 28 : 25, colW * 0.32);
    list.forEach(([id, m], idx) => {
      const b = Math.floor(idx / perBlock), r = idx % perBlock;
      const bx = blockX(b);
      const y = HEAD + TH + ROW * r;
      if (r % 2) {
        c.fillStyle = "rgba(255,255,255,.04)";
        c.fillRect(bx, y, BW, ROW);
      }
      const cy = y + ROW / 2;
      const hurt = isInjured(id);
      c.textAlign = "left";
      c.font = `700 ${NAME_FONT}px ${BODY}`;
      c.fillStyle = hurt ? "rgba(255,255,255,.5)" : "#ffffff";
      const only = isInOnly(S.date, id);
      const onlyTag = only && !dayMode; // 출석체크 그림에서는 구분하지 않고 출석으로만 보인다
      const nameMax = NAME_W - 30 - (hurt ? 64 : 0) - (onlyTag ? 100 : 0);
      c.fillText(m.name, bx + 22, cy + 1, nameMax);
      let tagX = bx + 22 + Math.min(c.measureText(m.name).width, nameMax) + 10;
      c.font = `700 20px ${BODY}`;
      if (hurt) {
        c.fillStyle = "#ff8a7a";
        c.fillText(L("부상", "Inj."), tagX, cy + 2);
        tagX += c.measureText(L("부상", "Inj.")).width + 10;
      }
      if (onlyTag) {
        c.fillStyle = "#b9c7be";
        c.fillText(L("출석만", "Here only"), tagX, cy + 2);
      }
      c.textAlign = "center";
      games.forEach((g, i) => {
        const cx = colX(bx, i);
        const on = isOn(id, g);
        const sub = on && subAt(id, g);
        const pos = on && !sub ? posAt(id, g) : null;
        c.beginPath();
        c.arc(cx, cy, R, 0, Math.PI * 2);
        if (!on) {
          c.strokeStyle = "rgba(255,255,255,.22)";
          c.lineWidth = 3;
          c.stroke();
          return;
        }
        if (sub) {
          // 교체: 화면과 같은 주황 동그라미에 "교체"
          c.fillStyle = "#f08a24";
          c.fill();
          c.fillStyle = "#ffffff";
          c.font = `700 ${lang === "ko" ? 17 : 18}px ${BODY}`;
          c.fillText(L("교체", "Sub"), cx, cy + 1, R * 2 - 4);
          return;
        }
        const role = pos ? posRole(pos) : null;
        c.fillStyle = pos && colored ? roleColor(role) : pos === "GK" ? "#ffd23f" : "#ffffff";
        c.fill();
        if (pos) {
          c.fillStyle = colored ? darkText[role] || "#ffffff" : pos === "GK" ? "#2b2100" : "#174f2b";
          c.font = `700 ${pos.length > 2 ? 17 : 20}px ${BODY}`;
          c.fillText(pos, cx, cy + 1, R * 2 - 4);
        } else {
          // 체크만 한 칸: 초록 체크 표시
          c.strokeStyle = "#1f7a3e";
          c.lineWidth = 5;
          c.lineCap = "round";
          c.lineJoin = "round";
          c.beginPath();
          c.moveTo(cx - R * 0.42, cy + R * 0.02);
          c.lineTo(cx - R * 0.1, cy + R * 0.34);
          c.lineTo(cx + R * 0.45, cy - R * 0.3);
          c.stroke();
        }
      });
      c.strokeStyle = "rgba(255,255,255,.08)";
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(bx, y + ROW);
      c.lineTo(bx + BW, y + ROW);
      c.stroke();
    });

    // 바닥 글씨
    c.textAlign = "right";
    c.textBaseline = "alphabetic";
    c.font = `500 24px ${BODY}`;
    c.fillStyle = "#6f8f78";
    c.fillText("Best Line-up", W - PAD, H - 26);

    return new Promise((resolve) => cv.toBlob(resolve, "image/png"));
  }

  function safeTeamName() { return tn(S.team).replace(/[\\/:*?"<>|\s]+/g, "_"); }

  function saveLineupImage() {
    const g = S.lineupGame;
    // 팀 이름·경기·상대팀은 그림 제목에 이미 있으니 창 제목은 비운다
    return openShot($("saveLineupBtn"), drawLineupImage,
      `${safeTeamName()}_${S.date}_${L(`${g}경기`, `game${g}`)}.png`,
      "");
  }

  // 경기별 출석 그림에 넣을 회원: false = 전체, true = 출석자만 (마지막 선택을 기억)
  const ATTIMG_KEY = "soccer-local-attimg";
  let attImgOnlyIn = false;
  try { attImgOnlyIn = localStorage.getItem(ATTIMG_KEY) === "in"; } catch (e) { /* 읽기 불가 시 전체 */ }
  function setAttImgFilter(v) {
    if ((v === "in") === attImgOnlyIn) return;
    attImgOnlyIn = v === "in";
    try { localStorage.setItem(ATTIMG_KEY, attImgOnlyIn ? "in" : "all"); } catch (e) { /* 저장 불가 시 이번만 적용 */ }
    saveAttendanceImage(); // 열린 창의 그림을 다시 그린다
  }

  function saveAttendanceImage() {
    if (S.mode !== "live") { toast(L("기록을 불러온 뒤에 다시 눌러 주세요.", "Please try again after records load.")); return; }
    if (!activeMembers().length) { toast(L("회원을 먼저 추가해 주세요.", "Add members first.")); return; }
    return openShot($("saveAttBtn"), drawAttendanceImage,
      `${safeTeamName()}_${S.date}_${L("출석", "attendance")}.png`,
      // 팀 이름·날짜·출석은 그림 제목에 이미 있으니 창 제목은 비운다
      "");
  }

  // 그림을 화면에 띄운다. 휴대폰은 그림을 길게 눌러 사진에 저장하는 것이 가장 확실하다
  let shot = null; // {blob, name, dataUrl}
  async function openShot(btn, draw, name, title, opp) {
    btn.disabled = true;
    try {
      const blob = await draw();
      if (!blob) throw new Error("no blob");
      const dataUrl = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = reject;
        r.readAsDataURL(blob);
      });
      shot = { blob, name, dataUrl };
      const touch = window.matchMedia("(pointer: coarse)").matches;
      const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      $("imgPreview").src = dataUrl;
      $("imgPreview").alt = opp ? `${title} vs ${opp}` : title || (draw === drawLineupImage ? L("포지션 배치 그림", "Line-up image") : L("출석 그림", "Attendance image"));
      // 창 제목: 상대팀이 있으면 다음 줄에 "VS 상대팀" (VS는 빨강)
      const head = $("imgModalTitle");
      head.replaceChildren(title);
      if (opp) {
        const line = document.createElement("span");
        line.className = "img-opp";
        const vs = document.createElement("span");
        vs.className = "vs";
        vs.textContent = "VS";
        line.append(vs, ` ${opp}`);
        head.append(line);
      }
      // 안내는 아이폰에서만: '파일로 저장'은 '파일' 앱에 들어가므로, 사진 앱에 넣는 법을 알려 준다.
      // 안드로이드·PC는 '파일로 저장'이면 충분해 안내를 숨기고 그림을 크게 보여 준다
      const showTip = touch && ios;
      $("imgTip").hidden = !showTip;
      $("imgTip").closest(".img-card").classList.toggle("no-tip", !showTip);
      $("imgTip").innerHTML = showTip
        ? L("사진 앱에 넣으려면 그림을 <b>길게 눌러</b> <b>'사진 앱에 저장'</b>을 고르세요.", "To add it to Photos, <b>press and hold</b> the image and choose <b>'Save to Photos'</b>.")
        : "";
      const file = new File([blob], name, { type: "image/png" });
      $("imgShareBtn").hidden = !(navigator.canShare && navigator.canShare({ files: [file] }));
      // 전체/출석자만 선택은 경기별 출석 그림에서만
      $("imgFilterSeg").hidden = !(draw === drawAttendanceImage && S.attMode !== "day");
      document.querySelectorAll("#imgFilterSeg [data-imgfilter]").forEach((b) =>
        b.setAttribute("aria-pressed", (b.dataset.imgfilter === "in") === attImgOnlyIn));
      const wasOpen = !$("imgModal").hidden; // 선택을 바꿔 다시 그릴 때는 포커스를 옮기지 않는다
      $("imgModal").hidden = false;
      document.body.classList.add("modal-open");
      if (!wasOpen) $("imgCloseBtn").focus();
    } catch (e) {
      toast(L("그림을 만들지 못했습니다. 다시 눌러 주세요.", "Couldn't create the image. Please try again."));
    } finally {
      btn.disabled = false;
    }
  }

  function closeImageModal() {
    $("imgModal").hidden = true;
    document.body.classList.remove("modal-open");
    $("imgPreview").removeAttribute("src");
    shot = null;
  }

  function downloadShot() {
    if (!shot) return;
    const url = URL.createObjectURL(shot.blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = shot.name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast(L("'다운로드'에 저장했습니다.", "Saved to Downloads."), 1500); // 휴대폰은 브라우저 저장 알림도 따로 뜨므로 짧게
  }

  async function shareShot() {
    if (!shot) return;
    try {
      await navigator.share({ files: [new File([shot.blob], shot.name, { type: "image/png" })], title: shot.name });
      toast(L("그림을 공유했습니다.", "Image shared."));
    } catch (e) {
      if (e?.name !== "AbortError") toast(L("공유하지 못했습니다. 그림을 길게 눌러 저장해 주세요.", "Couldn't share. Press and hold the image to save it."));
    }
  }

  // ---------- 회원 ----------
  function addMembers(names) {
    const taken = names.map((n) => [n, nameTakenBy(n)]).filter(([, m]) => m);
    const fresh = names.filter((n) => !nameTakenBy(n));
    if (taken.length) {
      const [n, m] = taken[0];
      toast(m.team === S.team
        ? L(`${n} 님은 이미 ${tn(m.team)}에 있습니다.`, `${n} is already on ${tn(m.team)}.`)
        : L(`${n} 님은 ${tn(m.team)} 회원입니다. 회원 관리에서 팀을 옮길 수 있습니다.`, `${n} is a member of ${tn(m.team)}. You can move teams in Members.`));
    }
    if (!fresh.length) return;
    const team = S.team;
    write(() => dbAddMembers(team, fresh),
      (n) => L(`${tn(team)}에 ${n ?? fresh.length}명을 추가했습니다${taken.length ? ` (이미 있는 ${taken.length}명 제외)` : ""}.`,
               `Added ${n ?? fresh.length} to ${tn(team)}${taken.length ? ` (${taken.length} already listed)` : ""}.`));
  }

  async function moveMember(id, team) {
    const m = S.members.get(id);
    if (!m || m.team === team) return true;
    return write(() => dbSetTeam(id, team),
      L(`${m.name} 님을 ${tn(team)}으로 옮겼습니다.`, `Moved ${m.name} to ${tn(team)}.`));
  }

  function removeMember(id) {
    const name = memberName(id);
    write(() => dbSetActive(id, false),
      L(`${name} 님을 명단에서 뺐습니다. 지난 기록은 남아 있습니다.`, `Removed ${name} from the roster. Past records are kept.`));
  }

  function restoreMember(id) {
    const m = S.members.get(id);
    if (!m) return;
    const other = nameTakenBy(m.name, id);
    if (other) { toast(L(`같은 이름(${m.name})의 회원이 이미 ${tn(other.team)} 명단에 있습니다.`, `A member named ${m.name} is already on ${tn(other.team)}.`)); return; }
    write(() => dbSetActive(id, true),
      L(`${m.name} 님을 명단에 다시 넣었습니다.`, `${m.name} is back on the roster.`));
  }

  function purgeMember(id) {
    const name = memberName(id);
    write(() => dbPurge(id),
      L(`${name} 님의 회원 정보와 모든 출석·포지션 기록을 완전히 삭제했습니다.`, `Permanently deleted ${name} and all attendance and lineup records.`));
  }

  // ---------- 여러 명 팀 이동 (선택 모드) ----------
  function enterBulk() {
    S.bulk = true;
    S.bulkSel = new Set();
    S.editId = null; S.editDraft = null; S.editTeam = null;
    S.confirmDel = null;
    renderMembers();
  }
  function exitBulk() {
    S.bulk = false;
    S.bulkSel = new Set();
    renderMembers();
  }
  function toggleBulkPick(id) {
    if (S.bulkSel.has(id)) S.bulkSel.delete(id);
    else S.bulkSel.add(id);
    renderMembers();
  }
  // 고른 회원을 한 번에 옮긴다: 저장도 한 번, 실패하면 모두 되돌아간다
  async function bulkMove() {
    const team = S.bulkTeam;
    const ids = [...S.bulkSel].filter((id) => { const m = S.members.get(id); return m && m.active !== false && m.team !== team; });
    if (!ids.length || !activeTeams().some(([t]) => t === team)) return;
    const ok = await write(() => ids.forEach((id) => dbSetTeam(id, team)),
      ids.length === 1
        ? L(`${memberName(ids[0])} 님을 ${tn(team)}으로 옮겼습니다.`, `Moved ${memberName(ids[0])} to ${tn(team)}.`)
        : L(`${ids.length}명을 ${tn(team)}으로 옮겼습니다.`, `Moved ${ids.length} members to ${tn(team)}.`));
    if (ok) exitBulk();
  }

  function renderBulk(active) {
    const others = activeTeams().filter(([t]) => t !== S.team);
    const btn = $("bulkBtn");
    // 옮길 팀이 없거나 회원이 없으면 선택 모드를 쓸 수 없다
    if (!others.length || (!active.length && !S.bulk)) S.bulk = false;
    // 선택 모드 중에는 숨긴다 (막대의 "취소"로 닫는다)
    btn.hidden = !others.length || !active.length || S.bulk;
    btn.textContent = L("팀 이동", "Move team");
    $("memberPanel").classList.toggle("bulk-mode", S.bulk);
    const bar = $("bulkBar");
    bar.hidden = !S.bulk;
    if (!S.bulk) { bar.replaceChildren(); return; }
    // 지금 팀 명단에 없는 회원은 선택에서 뺀다
    const ids = new Set(active.map(([id]) => id));
    for (const id of [...S.bulkSel]) if (!ids.has(id)) S.bulkSel.delete(id);
    if (!others.some(([t]) => t === S.bulkTeam)) S.bulkTeam = others[0][0];
    const n = S.bulkSel.size;

    const count = document.createElement("span");
    count.className = "bulk-count num";
    count.textContent = L(`${n}명 선택`, `${n} selected`);
    const all = document.createElement("button");
    all.type = "button";
    all.className = "row-btn";
    const allOn = n === active.length && n > 0;
    all.textContent = allOn ? L("선택 해제", "Clear") : L("전체 선택", "Select all");
    all.addEventListener("click", () => {
      S.bulkSel = allOn ? new Set() : new Set(ids);
      renderMembers();
    });
    const sel = document.createElement("select");
    sel.className = "team-sel";
    sel.setAttribute("aria-label", L("옮길 팀", "Move to team"));
    others.forEach(([t]) => sel.add(new Option(tn(t), t)));
    sel.value = S.bulkTeam;
    sel.addEventListener("change", () => { S.bulkTeam = sel.value; });
    const go = document.createElement("button");
    go.type = "button";
    go.className = "btn bulk-go";
    go.textContent = L("이동", "Move");
    go.disabled = !n;
    go.addEventListener("click", bulkMove);
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "row-btn";
    cancel.textContent = L("취소", "Cancel");
    cancel.addEventListener("click", exitBulk);
    const left = document.createElement("div");
    left.className = "bulk-left";
    left.append(count, all);
    const right = document.createElement("div");
    right.className = "bulk-right";
    right.append(sel, go, cancel);
    bar.replaceChildren(left, right);
  }

  // 이름 수정과 팀 이동을 함께 저장
  async function saveMember(id, raw, team) {
    const m = S.members.get(id);
    const name = String(raw || "").trim().slice(0, 40);
    if (!m) return;
    if (!name) { toast(L("이름을 입력해 주세요.", "Please enter a name.")); return; }
    if (name !== m.name) {
      const other = nameTakenBy(name, id);
      if (other) { toast(L(`같은 이름(${name})의 회원이 이미 ${tn(other.team)}에 있습니다.`, `A member named ${name} is already on ${tn(other.team)}.`)); return; }
      const ok = await write(() => dbRename(id, name),
        L(`${m.name} → ${name}(으)로 이름을 바꿨습니다.`, `Renamed ${m.name} → ${name}.`));
      if (!ok) return;
    }
    if (team !== m.team && !(await moveMember(id, team))) return;
    S.editId = null;
    S.editDraft = null;
    S.editTeam = null;
    renderMembers();
  }

  // ---------- 팀 이름 변경 (지금 고른 팀) ----------
  function renderTeamName() {
    const row = $("teamNameRow");
    row.replaceChildren();
    if (!S.editTeamName) {
      const label = document.createElement("span");
      label.className = "muted";
      label.textContent = L("팀 이름", "Team name");
      const name = document.createElement("b");
      name.textContent = tn(S.team);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "row-btn";
      btn.textContent = L("변경", "Edit");
      btn.setAttribute("aria-label", L(`${tn(S.team)} 이름 변경`, `Rename ${tn(S.team)}`));
      btn.addEventListener("click", () => {
        S.editTeamName = true;
        renderTeamName();
      });
      row.append(label, name, btn);
      return;
    }
    const input = document.createElement("input");
    input.type = "text";
    input.id = "teamNameInput";
    input.className = "edit-input";
    input.maxLength = 12;
    input.value = tn(S.team);
    input.setAttribute("aria-label", L("새 팀 이름", "New team name"));
    const save = document.createElement("button");
    save.type = "button";
    save.className = "row-btn";
    save.textContent = L("저장", "Save");
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "row-btn";
    cancel.textContent = L("취소", "Cancel");
    const doCancel = () => { S.editTeamName = false; renderTeamName(); };
    const doSave = () => saveTeamName(input.value);
    save.addEventListener("click", doSave);
    cancel.addEventListener("click", doCancel);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); doSave(); }
      if (e.key === "Escape") doCancel();
    });
    row.append(input, save, cancel);
    setTimeout(() => { input.focus(); input.select(); }, 0);
  }

  async function saveTeamName(raw) {
    const name = String(raw || "").trim().slice(0, 12);
    const team = S.team, before = tn(team);
    if (!name) { toast(L("팀 이름을 입력해 주세요.", "Please enter a team name.")); return; }
    if (name === before) { S.editTeamName = false; renderTeamName(); return; }
    if (activeTeams().some(([t]) => t !== team && tn(t).toLowerCase() === name.toLowerCase())) {
      toast(L("다른 팀이 이미 쓰는 이름입니다.", "Another team already uses that name."));
      return;
    }
    const ok = await write(() => dbRenameTeam(team, name),
      L(`${before} → ${name}(으)로 팀 이름을 바꿨습니다.`, `Renamed team ${before} → ${name}.`));
    if (ok) { S.editTeamName = false; renderAll(); }
  }

  // ---------- 팀 관리: 추가 · 삭제 · 회원 전체 삭제 ----------
  // 두 번 눌러야 실행되는 빨간 버튼 (4초 안에 다시 누르지 않으면 원래대로)
  function teamConfirmButton(text, confirmText, stateKey, disabled, onConfirm) {
    const b = document.createElement("button");
    b.type = "button";
    const confirming = !disabled && S[stateKey] === S.team;
    b.className = "row-btn danger" + (confirming ? " confirm" : "");
    b.textContent = confirming ? confirmText : text;
    b.disabled = disabled;
    b.addEventListener("click", () => {
      const team = S.team;
      if (S[stateKey] === team) { S[stateKey] = null; onConfirm(team); return; }
      S[stateKey] = team;
      renderTeamTools();
      setTimeout(() => { if (S[stateKey] === team) { S[stateKey] = null; renderTeamTools(); } }, 4000);
    });
    return b;
  }

  function renderTeamTools() {
    const box = $("teamTools");
    box.replaceChildren();
    box.hidden = false;
    if (S.addingTeam) {
      const input = document.createElement("input");
      input.type = "text";
      input.id = "newTeamInput";
      input.className = "edit-input";
      input.maxLength = 12;
      input.placeholder = L("새 팀 이름", "New team name");
      input.setAttribute("aria-label", L("새 팀 이름", "New team name"));
      const add = document.createElement("button");
      add.type = "button";
      add.className = "btn"; // 회원 이름 "추가"와 같은 초록 버튼
      add.textContent = L("추가", "Add");
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "row-btn";
      cancel.textContent = L("취소", "Cancel");
      const doAdd = () => addTeam(input.value);
      const doCancel = () => { S.addingTeam = false; renderTeamTools(); };
      add.addEventListener("click", doAdd);
      cancel.addEventListener("click", doCancel);
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); doAdd(); }
        if (e.key === "Escape") doCancel();
      });
      box.append(input, add, cancel);
      setTimeout(() => input.focus(), 0);
      return;
    }
    const label = document.createElement("span");
    label.className = "muted";
    label.textContent = L("팀 관리", "Teams");
    box.append(label);
    if (activeTeams().length < TEAMS.length) {
      const add = document.createElement("button");
      add.type = "button";
      add.className = "row-btn";
      add.textContent = L("팀 추가", "Add team");
      add.addEventListener("click", () => { S.addingTeam = true; S.confirmTeamDel = null; S.confirmTeamPurge = null; renderTeamTools(); });
      box.append(add);
    }
    // 팀 추가를 못 하면 (3팀 모두 사용 중) 이 줄은 숨긴다
    box.hidden = box.children.length < 2;

    // 되돌릴 수 없는 버튼은 맨 아래 접힌 "팀 삭제 · 초기화" 칸 안에만 둔다
    const danger = $("teamDanger");
    danger.replaceChildren();
    const n = teamMembers(true).length;
    const last = activeTeams().length <= 1;
    // 회원도 없고 이름도 기본값인 마지막 팀은 지울 것이 없으니 칸 자체를 숨긴다
    $("dangerBox").hidden = n === 0 && last && S.teamNames[S.team] === DEFAULT_TEAM_NAME;
    danger.append(teamConfirmButton(L("회원 전체 삭제", "Delete all members"), L(`정말 ${n}명 모두 삭제할까요?`, `Really delete all ${n}?`), "confirmTeamPurge", n === 0, purgeTeamMembers));
    // 마지막 한 팀은 지우는 대신 "팀 초기화" (회원·기록을 지우고 이름을 팀1로)
    const del = last
      ? teamConfirmButton(L("팀 초기화", "Reset team"), L("정말 초기화할까요? 회원·기록 모두 삭제", "Really reset? Members and records too"), "confirmTeamDel", false, resetTeam)
      : teamConfirmButton(L("팀 삭제", "Delete team"), L("정말 삭제할까요? 회원·기록 모두 삭제", "Really delete? Members and records too"), "confirmTeamDel", false, deleteTeam);
    if (last) del.title = L(`회원과 기록을 모두 지우고 팀 이름을 "${RESET_TEAM_NAME}"(으)로 되돌립니다`, `Deletes all members and records and renames the team to "${DEFAULT_TEAM_NAME_EN}"`);
    danger.append(del);
  }

  async function addTeam(raw) {
    const name = String(raw || "").trim().slice(0, 12);
    if (!name) { toast(L("팀 이름을 입력해 주세요.", "Please enter a team name.")); return; }
    if (activeTeams().some(([t]) => tn(t).toLowerCase() === name.toLowerCase())) { toast(L("다른 팀이 이미 쓰는 이름입니다.", "Another team already uses that name.")); return; }
    let team = null;
    const ok = await write(() => { team = dbAddTeam(name); }, L(`${name} 팀을 추가했습니다. 회원을 추가해 주세요.`, `Added team ${name}. Now add members.`));
    if (ok) { S.addingTeam = false; setTeam(team); }
  }

  function resetTeam(team) {
    const name = tn(team);
    write(() => {
      dbResetTeam(team);
      S.shownGames.clear();
    }, L(`${name}을(를) 초기화했습니다.\n회원과 기록을 모두 지우고\n이름을 "${RESET_TEAM_NAME}"(으)로 바꿨습니다.`,
         `Reset ${name}.\nMembers and records deleted,\nrenamed to "${DEFAULT_TEAM_NAME_EN}".`), 4000);
  }

  function deleteTeam(team) {
    const name = tn(team);
    write(() => {
      dbDeleteTeam(team);
      switchToTeam(activeTeams()[0][0]);
    }, L(`${name}을(를) 삭제했습니다.\n회원과 기록도 모두 지웠습니다.`, `Deleted ${name}.\nIts members and records are gone too.`), 4000);
  }

  function purgeTeamMembers(team) {
    const name = tn(team);
    write(() => dbPurgeTeamMembers(team), (n) => L(`${name} 회원 ${n}명과\n그 기록을 모두 삭제했습니다.`, `Deleted ${n} members of ${name}\nand their records.`), 4000);
  }

  // 화면을 다시 그리지 않고 지금 팀만 바꾼다 (주소 # 와 마지막 팀 기억도 함께)
  function switchToTeam(team) {
    S.team = team;
    S.editTeamName = false;
    S.addingTeam = false;
    S.confirmTeamDel = null;
    S.confirmTeamPurge = null;
    $("dangerBox").open = false;
    S.rankOpen = null;
    S.pickSlot = null;
    S.editId = null;
    S.confirmDel = null;
    S.confirmPurge = null;
    S.bulk = false;
    S.bulkSel = new Set();
    try { localStorage.setItem(TEAM_KEY, team); } catch (e) { /* 저장 불가 시 무시 */ }
    const hash = "#" + TEAMS.find(([t]) => t === team)[1];
    // 뒤로가기 막이 기록(history.state)은 그대로 두고 주소만 바꾼다
    if (location.hash !== hash) history.replaceState(history.state, "", hash);
  }

  function setTeam(team) {
    if (!TEAMS.some(([t]) => t === team) || !isActiveTeam(team)) return;
    switchToTeam(team);
    renderAll();
  }

  function renderTeams() {
    const box = $("teamTabs");
    box.replaceChildren();
    const teams = activeTeams();
    // 팀 2개는 줄을 반씩 나눠 이름이 잘리지 않게, 1개면 절반 폭만 차지 (CSS의 .few.one)
    box.style.gridTemplateColumns = `repeat(${teams.length}, 1fr)`;
    box.classList.toggle("few", teams.length < 3);
    box.classList.toggle("one", teams.length === 1);
    // 고른 팀 이름이 길면 (휴대폰) 나머지 팀 글씨를 조금 줄인다
    box.classList.toggle("long", teams.length > 1 && tn(S.team).length > 4);
    for (const [t] of teams) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = `${tn(t)}`;
      b.setAttribute("aria-pressed", t === S.team);
      b.addEventListener("click", () => setTeam(t));
      box.append(b);
    }
    $("teamAddBtn").hidden = teams.length >= TEAMS.length;
  }

  // 상단 + 버튼: 회원 화면으로 가서 새 팀 이름 입력칸을 연다
  function startAddTeam() {
    S.addingTeam = true;
    S.confirmTeamDel = null;
    S.confirmTeamPurge = null;
    setView("members");
    renderTeamTools();
    $("teamTools").scrollIntoView({ block: "center", behavior: "smooth" });
  }

  // ---------- 백업 · 복원 ----------
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  function daysSince(iso) { return Math.floor((Date.now() - new Date(iso).getTime()) / 86400000); }

  function markBackedUp() {
    S.lastBackup = new Date().toISOString();
    kvSet("lastBackup", S.lastBackup).catch(() => {});
    renderBackup();
  }

  // 백업 파일을 만들어 저장·공유 창을 띄운다 (그림 저장과 같은 방식)
  let backup = null; // {blob, name, shareFile}
  function openBackup() {
    if (S.mode !== "live") { toast(L("저장소를 열지 못해 백업할 수 없습니다.", "Storage couldn't be opened, so a backup can't be made.")); return; }
    const text = JSON.stringify(snapshot(), null, 1);
    const name = `${L("출석부_백업", "lineup_backup")}_${ymd(new Date())}.json`;
    const blob = new Blob([text], { type: "application/json" });
    // 안드로이드 크롬은 .json 파일 공유를 막는데, canShare()는 파일 종류를 보지 않아 true를 돌려준다.
    // 그래서 공유는 항상 같은 내용의 .txt로 한다 (불러오기는 .txt도 받는다)
    let shareFile = null;
    try {
      const asText = new File([text], name.replace(/\.json$/, ".txt"), { type: "text/plain" });
      if (navigator.canShare?.({ files: [asText] })) shareFile = asText;
    } catch (e) { shareFile = null; }
    backup = { blob, name, shareFile };
    $("backupModalTitle").textContent = name;
    $("backupTip").innerHTML = `${esc(countText(countData(S)))}<br>` +
      (shareFile ? L("<b>파일로 저장</b>하거나 <b>공유하기</b>로 카톡·드라이브에 보내 두세요.", "<b>Save the file</b> or use <b>Share</b> to send it to a chat app or cloud drive.")
                 : L("<b>파일로 저장</b>한 뒤 카톡·드라이브 등에 올려 두세요.", "<b>Save the file</b>, then keep a copy in a chat app or cloud drive.")) +
      L(" 폰을 바꾸거나 앱을 지웠을 때 이 파일로 되살릴 수 있습니다.", " If you change phones or delete the app, you can restore from this file.");
    $("backupShareBtn").hidden = !shareFile;
    // 지난번 "저장 완료" 표시는 지운다
    $("backupDownloadBtn").textContent = L("파일로 저장", "Save file");
    $("backupShareBtn").innerHTML = L("공유하기<br>(카톡·드라이브)", "Share<br>(chat · drive)");
    $("backupDownloadBtn").classList.remove("done"); $("backupDownloadBtn").disabled = false;
    $("backupShareBtn").classList.remove("done"); $("backupShareBtn").disabled = false;
    $("backupModal").hidden = false;
    document.body.classList.add("modal-open");
    $("backupCloseBtn").focus();
  }

  function closeBackup() {
    $("backupModal").hidden = true;
    document.body.classList.remove("modal-open");
    backup = null;
  }

  function downloadBackup() {
    if (!backup) return;
    const url = URL.createObjectURL(backup.blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = backup.name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    markBackedUp();
    // 저장했다는 것이 보이도록 버튼을 "저장 완료"로 바꾼다 (창은 그대로: 공유도 할 수 있게)
    $("backupDownloadBtn").textContent = L("✓ 저장 완료", "✓ Saved");
    $("backupDownloadBtn").classList.add("done"); $("backupDownloadBtn").disabled = true; // 한 번 저장하면 다시 누를 수 없게
    toast(L("백업 파일을 저장했습니다.\n휴대폰은 '다운로드' 또는 '파일' 앱에서\n찾을 수 있습니다.", "Backup saved.\nOn a phone, look in the Downloads or Files app."), 4000);
  }

  // ---------- 명단 붙여넣기로 출석 체크 ----------
  // 한 줄에 한 명(쉼표로 이어 써도 됨). 앞의 순서 번호·기호, 띄어쓰기, 괄호 속 메모는 무시하고 이름을 맞춘다.
  // 다른 팀 회원도 찾아서 체크한다 (출석 기록에는 팀이 없어 그 팀 출석체크에 그대로 보인다)
  // 영어 이름: 대소문자·악센트(José = Jose)·전각 글자를 구분하지 않는다 (한글은 분해했다가 다시 합쳐 그대로)
  const nameNorm = (s) => String(s).normalize("NFKD").replace(/\p{M}/gu, "").normalize("NFC")
    .replace(/\([^)]*\)|\[[^\]]*\]/g, "").toLowerCase();
  const nameKey = (s) => nameNorm(s).replace(/[^\p{L}\p{N}]/gu, "");
  // 앞에서 글자·숫자 n개를 지난 바로 다음 글자 ("sam late"에서 3개 → " ")
  function charAfter(norm, n) {
    let c = 0;
    for (const ch of norm) {
      if (c === n) return ch;
      if (/[\p{L}\p{N}]/u.test(ch)) c++;
    }
    return "";
  }
  // 못 온다는 말. 분명한 말(불참·못 가요)은 늘 빼고, 사유(부상·출장 등)는 "참석·늦참"처럼 온다는 말이 함께 있으면 빼지 않는다
  const OUT_SURE = /불참|미참|불가|결석|못|안\s*(?:가|감|갑|갈|와|옴|옵|올|나)|\b(?:absent|out|can['’]?t|cannot|won['’]?t|not\s+(?:coming|going|playing|available)|unavailable|no\s*show)\b/;
  const OUT_WHY = /부상|다침|다쳐|다쳤|개인\s*(?:일정|사정|용무|일)|일정|출장|휴가|여행|병가|병원|입원|수술|아파|아픔|아픕|몸살|감기|독감|경조사|결혼식|장례|야근|근무|당직|쉽니다|쉴게|쉬어|쉼|\b(?:injured|injury|hurt|sick|ill|busy|trip|travel(?:l?ing)?|vacation|holiday|working|away)\b/;
  const COMING = /참석|참가|참여|출석|가능|늦|지각|갑니다|갈게|회복|복귀|\b(?:late|coming|ok|recovered|back)\b/;
  const saysOut = (note) => OUT_SURE.test(note) || (OUT_WHY.test(note) && !COMING.test(note));
  // 이름 뒤와 괄호 속에 적힌 말 (이름의 글자·숫자 n개를 뺀 나머지)
  function noteOf(line, n) {
    const inside = (String(line).match(/\([^)]*\)|\[[^\]]*\]/g) || []).join(" ");
    let c = 0, tail = "";
    for (const ch of nameNorm(line)) {
      if (c >= n) tail += ch;
      else if (/[\p{L}\p{N}]/u.test(ch)) c++;
    }
    return `${inside} ${tail}`.toLowerCase();
  }
  // "[불참]" "부상자 2명" "참석:" 같은 제목 줄인지: "out" | "in" | null
  function headKind(s) {
    const t = String(s).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s*\d+\s*명?\s*$/, "").trim();
    const word = t.replace(/\s*(?:자|인원|명단|회원|선수|list)$/, "").trim();
    if (/^(?:불참|미참|미참석|불참석|참석\s*불가|불가|결석|부상|개인\s*(?:일정|사정)|출장|휴가|여행|병가|absent|out|injured|not coming|away)$/.test(word)) return "out";
    if (/^(?:참석|참가|참여|출석|참석\s*확정|늦참|in|coming|attending)$/.test(word)) return "in";
    return null;
  }
  function parseRoster(text) {
    const memberByKey = new Map(); // key → [id…] (같은 key가 둘 이상이면 누구인지 모르므로 못 찾음으로)
    for (const [id, m] of S.members) {
      if (m.active === false) continue;
      const k = nameKey(m.name);
      if (k) memberByKey.set(k, [...(memberByKey.get(k) || []), id]);
    }
    // 이름 뒤에 붙은 말("홍길동님", "홍길동 늦참", "홍길동✅", "홍길동 2경기만")도 알아보도록,
    // 딱 맞는 이름이 없으면 그 줄이 회원 이름으로 "시작"하는지 본다 (가장 긴 이름 우선, 두 글자 이상만)
    const keysByLen = [...memberByKey.keys()].filter((k) => k.length >= 2).sort((a, b) => b.length - a.length);
    // 영어는 이름이 단어 중간에서 끝나면 안 된다: "Sam"이 "Samantha"·"Samuel"에 걸리지 않게
    // (바로 뒤가 띄어쓰기·기호·한글·숫자면 OK: "Sam late", "Sam✅", "Sam님")
    const lookup = (k, line) => {
      if (memberByKey.has(k)) return { ids: memberByKey.get(k), fuzzy: false };
      const norm = nameNorm(line);
      const hit = keysByLen.find((mk) => k.startsWith(mk) && !/\p{Script=Latin}/u.test(charAfter(norm, mk.length)));
      return hit ? { ids: memberByKey.get(hit), fuzzy: true } : null;
    };
    const found = [];      // [id] 새로 체크할 회원
    const already = [];    // [id] 이미 출석
    const missing = [];    // 못 찾은 이름 (적힌 그대로)
    const loose = new Map(); // id → 적힌 그대로 (이름 뒤에 다른 말이 붙어 있던 줄)
    const out = new Map();   // id → 적힌 그대로 (못 온다고 적혀 있어 뺀 회원)
    const seenIds = new Set();
    let outPart = false;     // "불참" 제목 아래를 읽는 중인지 (다음 "참석" 제목까지)
    for (const row of String(text).split(/[\r\n]+/)) {
      let body = row, rowOut = outPart;
      // 제목 줄: "[불참]"이면 아래 줄이 모두, "불참: 홍길동, 이순신"이면 그 줄만 못 오는 사람
      const kind = headKind(row);
      if (kind) { outPart = kind === "out"; continue; }
      const colon = row.match(/^([^:：\])>】]{1,14})[:：\])>】]+(.+)$/);
      const rowKind = colon && headKind(colon[1]);
      if (rowKind) { body = colon[2]; rowOut = rowKind === "out"; if (!rowOut) outPart = false; }
      let last = null; // 같은 줄에서 바로 앞에 읽은 회원 ("홍길동, 부상"처럼 사유를 쉼표로 이어 쓴 경우)
      for (const raw of body.split(/[,，、]+/)) {
        // 앞의 번호·목록 기호: "1.", "1)", "01 -", "①", "•", "-" 등
        const line = raw.replace(/^[\s\d０-９①-⑳.)\]:：\-–—·•*#~>]+/u, "").trim();
        const k = nameKey(line);
        if (!k) { if (last && saysOut(line)) out.set(last, `${S.members.get(last).name} ${line}`); continue; }
        const hit = lookup(k, line);
        if (!hit && last && saysOut(line)) { out.set(last, `${S.members.get(last).name}, ${line}`); continue; }
        if (!hit || hit.ids.length !== 1) { if (!missing.includes(line)) missing.push(line); continue; }
        const id = last = hit.ids[0];
        if (rowOut || saysOut(noteOf(line, nameKey(S.members.get(id).name).length))) out.set(id, line);
        if (seenIds.has(id)) continue;
        seenIds.add(id);
        if (hit.fuzzy) loose.set(id, line);
        (attendedDay(S.date, id) ? already : found).push(id);
      }
    }
    // 한 번이라도 못 온다고 적힌 회원은 뺀다 (이미 체크된 출석은 지우지 않는다)
    const keep = (id) => !out.has(id);
    return { found: found.filter(keep), already: already.filter(keep), missing, loose, out };
  }

  function renderPasteResult() {
    const { found, already, missing, loose, out } = parseRoster($("pasteInput").value);
    const who = (ids) => ids.map((id) => {
      const m = S.members.get(id);
      const team = m.team === S.team ? "" : ` <span class="pr-team">(${esc(tn(m.team))})</span>`;
      // 이름 뒤에 다른 말이 붙어 있던 줄은 어떤 줄을 이 회원으로 읽었는지 보여 준다
      const src = loose.has(id) ? ` <span class="pr-team">← ${esc(loose.get(id))}</span>` : "";
      return `${esc(m.name)}${team}${src}`;
    }).join(", ");
    const parts = [];
    if (found.length) parts.push(`<p class="pr-ok"><span class="pr-label">${L(`체크할 회원 ${found.length}명`, `To check in: ${found.length}`)}</span> · ${who(found)}</p>`);
    if (already.length) parts.push(`<p><span class="pr-label">${L(`이미 출석 ${already.length}명`, `Already in: ${already.length}`)}</span> · ${who(already)}</p>`);
    if (out.size) {
      const list = [...out].map(([id, src]) => {
        const name = S.members.get(id).name;
        const was = attendedDay(S.date, id) ? L(" · 이미 출석됨", " · already in") : "";
        const note = (src === name ? "" : `← ${esc(src)}`) + was;
        return esc(name) + (note ? ` <span class="pr-team">${note}</span>` : "");
      });
      parts.push(`<p class="pr-out"><span class="pr-label">${L(`못 와서 뺀 회원 ${out.size}명`, `Left out (not coming): ${out.size}`)}</span> · ${list.join(", ")}</p>`);
    }
    if (missing.length) parts.push(`<p class="pr-miss"><span class="pr-label">${L(`못 찾은 이름 ${missing.length}개`, `Not found: ${missing.length}`)}</span> · ${missing.map(esc).join(", ")}</p>`);
    $("pasteResult").innerHTML = parts.join("");
    // 읽은 이름이 하나라도 있으면 누를 수 있다 (새로 체크할 회원이 없으면 누를 때 이유를 알려 준다)
    $("pasteOk").disabled = !(found.length || already.length || missing.length || out.size);
    $("pasteOk").textContent = found.length ? L(`${found.length}명 출석 체크`, `Check in ${found.length}`) : L("출석 체크", "Check in");
  }

  function openPaste() {
    $("pasteInput").value = "";
    renderPasteResult();
    $("pasteModal").hidden = false;
    document.body.classList.add("modal-open");
    $("pasteInput").focus();
  }
  function closePaste() {
    $("pasteModal").hidden = true;
    document.body.classList.remove("modal-open");
  }
  async function applyPaste() {
    const { found, already, missing, out } = parseRoster($("pasteInput").value);
    // 새로 체크할 회원이 없으면 아무 일 없이 끝나지 않게 이유를 알려 준다
    if (!found.length) {
      if (out.size && !already.length && !missing.length) {
        toast(L(`체크할 회원이 없습니다.\n명단의 ${out.size}명 모두 못 온다고 적혀 있습니다.`, `No one to check in.\nAll ${out.size} are marked as not coming.`), 3500);
        return;
      }
      if (already.length && !missing.length) {
        closePaste();
        toast(L(`추가된 인원이 없습니다.\n붙여넣은 ${already.length}명 모두 이미 출석입니다.`, `No one added.\nAll ${already.length} are already checked in.`), 3500);
      } else if (already.length) {
        toast(L(`새로 체크할 회원이 없습니다.\n이미 출석 ${already.length}명, 못 찾은 이름 ${missing.length}개`, `No one new to check in.\n${already.length} already in, ${missing.length} not found`), 3500);
      } else {
        toast(L(`명단에서 회원 이름을 찾지 못했습니다.\n회원 탭에 등록된 이름과 같은지 확인해 주세요.`, `No member names found in the list.\nCheck they match the names in Members.`), 3500);
      }
      return;
    }
    if (guardPast()) return;
    const others = found.filter((id) => S.members.get(id).team !== S.team).length;
    const date = S.date;
    closePaste();
    // 체크한 결과가 보이도록 출석체크 탭으로 바꾼다
    if (S.attMode !== "day") setAttMode("day");
    await write(() => { for (const id of found) dbSetAttendance(date, id, [1], true); },
      (others ? L(`${found.length}명을 출석 체크했습니다 (다른 팀 ${others}명 포함).`, `Checked in ${found.length} (${others} from other teams).`)
             : L(`${found.length}명을 출석 체크했습니다.`, `Checked in ${found.length}.`))
        + (already.length ? L(`\n이미 출석 ${already.length}명은 그대로입니다.`, `\n${already.length} already in, unchanged.`) : "")
        + (out.size ? L(`\n못 온다고 적힌 ${out.size}명은 뺐습니다.`, `\n${out.size} not coming, left out.`) : ""));
  }

  async function shareBackup() {
    if (!backup?.shareFile) return;
    try {
      await navigator.share({ files: [backup.shareFile], title: backup.name });
      markBackedUp();
      $("backupShareBtn").textContent = L("✓ 보내기 완료", "✓ Sent");
      $("backupShareBtn").classList.add("done"); $("backupShareBtn").disabled = true;
      toast(L("백업 파일을 보냈습니다.", "Backup file sent."));
    } catch (e) {
      if (e?.name !== "AbortError") toast(L("공유하지 못했습니다.\n'파일로 저장'을 눌러 주세요.", "Couldn't share.\nTap 'Save file' instead."), 4000);
    }
  }

  // 중요한 작업 확인 창 (confirm()은 앱·웹뷰에서 안 뜨는 경우가 있어 직접 만든다)
  let askResolve = null;
  function askConfirm(title, html, okLabel) {
    if (askResolve) closeAsk(false);
    $("askTitle").textContent = title;
    $("askText").innerHTML = html;
    $("askOk").textContent = okLabel || L("확인", "OK");
    $("askModal").hidden = false;
    document.body.classList.add("modal-open");
    $("askCancel").focus();
    return new Promise((resolve) => { askResolve = resolve; });
  }
  function closeAsk(ok) {
    if (!askResolve) return;
    const r = askResolve;
    askResolve = null;
    $("askModal").hidden = true;
    document.body.classList.remove("modal-open");
    r(ok);
  }

  // 이 폰의 기록 전체를 바꾼다 (백업 불러오기)
  async function replaceAll(parsed, okMsg) {
    applyData(parsed);
    S.editTeamName = false;
    S.shownGames.clear();
    S.pickSlot = null;
    S.rankOpen = null;
    S.editId = null;
    S.confirmDeleteDay = null;
    renderAll();
    try {
      await persistData();
      toast(okMsg);
    } catch (e) {
      handleErr(e);
      await revert();
    }
  }

  function overwriteText(src, incoming) {
    const now = countData(S);
    return `${src}<br><b>${esc(countText(incoming))}</b><br><br>` +
      (now.members || now.days
        ? L(`지금 이 폰의 기록(${esc(countText(now))})을 <b>모두 지우고</b> 이 내용으로 바꿉니다. 되돌릴 수 없으니 필요하면 먼저 백업 파일을 저장하세요.`,
            `This will <b>erase all records</b> on this phone (${esc(countText(now))}) and replace them. This can't be undone, so save a backup first if needed.`)
        : L("이 폰에는 아직 기록이 없습니다. 이 내용으로 시작합니다.", "There are no records on this phone yet. You'll start with this data."));
  }

  async function importBackupFile(file) {
    if (S.mode !== "live") { toast(L("저장소를 열지 못해 불러올 수 없습니다.", "Storage couldn't be opened, so the backup can't be loaded.")); return; }
    if (file.size > MAX_BACKUP_BYTES) { toast(L("백업 파일이 너무 큽니다. 출석부 백업 파일이 맞는지 확인해 주세요.", "This file is too large. Make sure it's a backup from this app.")); return; }
    let parsed = null;
    try { parsed = parseData(JSON.parse(await file.text())); } catch (e) { parsed = null; }
    if (!parsed) { toast(L("출석부 백업 파일이 아닙니다. 백업 파일 저장으로 만든 파일을 골라 주세요.", "Not a backup file. Choose a file made with 'Save backup'.")); return; }
    const c = countData(parsed);
    const ok = await askConfirm(L("백업 불러오기", "Restore backup"), overwriteText(`${L("파일", "File")}: ${esc(file.name)}`, c), L("덮어쓰기", "Replace"));
    if (ok) await replaceAll(parsed, L(`백업을 불러왔습니다.\n${countText(c)}`, `Backup restored.\n${countText(c)}`));
  }

  // ---------- 저장 공간 보호 (브라우저가 공간 부족 때 임의로 지우지 않도록 요청) ----------
  async function askPersist() {
    try {
      if (!navigator.storage?.persisted) S.persisted = null;
      else {
        let p = await navigator.storage.persisted();
        if (!p && navigator.storage.persist) p = await navigator.storage.persist();
        S.persisted = p;
      }
    } catch (e) { S.persisted = null; }
    renderBackup();
  }

  function renderBackup() {
    const c = countData(S);
    $("dataCount").textContent = S.mode === "live" ? countText(c) : "-";
    const lb = S.lastBackup;
    const ago = lb ? daysSince(lb) : null;
    $("lastBackup").textContent = lb
      ? `${label(ymd(new Date(lb)), true)} (${ago <= 0 ? L("오늘", "today") : L(`${ago}일 전`, `${ago} day${ago === 1 ? "" : "s"} ago`)})`
      : L("아직 없음", "Never");
    $("persistState").textContent = S.persisted === true ? L("보호됨 (자동 삭제 안 됨)", "Protected (won't be auto-cleared)")
      : S.persisted === false ? L("보호 안 됨 (지워질 수 있음)", "Not protected (may be cleared)") : L("확인할 수 없음", "Unknown");
    $("persistState").classList.toggle("warn", S.persisted === false);
    // 알림 주기가 지나도록 백업하지 않았으면: 마지막 백업 날짜를 경고색으로, 위에 알림줄
    // 한 번도 안 했으면 가장 먼저 등록한 회원 날짜부터 센다 (처음 쓰자마자 알림이 뜨지 않게)
    let since = ago;
    if (!lb) {
      const first = [...S.members.values()].map((m) => m.created_at).filter(Boolean).sort()[0];
      since = first ? daysSince(first) : Infinity;
    }
    const due = S.mode === "live" && c.members > 0 && remindDays > 0 && since >= remindDays;
    $("lastBackup").classList.toggle("warn", due);
    let snoozed = false;
    try { snoozed = localStorage.getItem(SNOOZE_KEY) === ymd(new Date()); } catch (e) { /* 무시 */ }
    $("backupBar").hidden = !due || snoozed;
    if (due) {
      $("backupBarText").textContent = lb
        ? L(`마지막 백업 ${ago}일 전`, `Last backup ${ago} day${ago === 1 ? "" : "s"} ago`)
        : L("아직 백업한 적 없음", "Never backed up");
    }
    document.querySelectorAll("#remindSeg [data-remind]").forEach((b) => b.setAttribute("aria-pressed", Number(b.dataset.remind) === remindDays));
  }

  function setRemindDays(v) {
    const n = Number(v);
    if (!REMIND_CHOICES.includes(n)) return;
    remindDays = n;
    try { localStorage.setItem(REMIND_KEY, String(n)); } catch (e) { /* 저장 불가 시 이번만 적용 */ }
    renderBackup();
    toast(n ? L(`백업한 지 ${n === 90 ? "3개월이" : "한 달이"} 지나면 알려 드립니다.`, `You'll be reminded ${n === 90 ? "three months" : "a month"} after your last backup.`)
      : L("백업 알림을 껐습니다.", "Backup reminders are off."));
  }

  // ---------- 렌더 ----------
  // 그날 이 팀 회원 중 출석이 하나라도 있는지
  function hasAny(date) {
    const att = S.days.get(date)?.att || {};
    return Object.entries(att).some(([mid, gs]) =>
      S.members.get(mid)?.team === S.team && Object.values(gs).some((v) => v === true || v === "sub"));
  }

  function renderHeader() {
    // 휴대폰에서는 연도를 숨겨 한 줄에 들어가게 한다
    const d = parseYmd(S.date);
    const y = document.createElement("span");
    y.className = "y";
    if (lang === "ko") {
      y.textContent = `${d.getFullYear()}년 `;
      $("dateBig").replaceChildren(y, `${d.getMonth() + 1}월 ${d.getDate()}일 (${wd(d.getDay())})`);
    } else {
      y.textContent = `, ${d.getFullYear()}`;
      $("dateBig").replaceChildren(`${wd(d.getDay())}, ${MON_EN[d.getMonth()]} ${d.getDate()}`, y);
    }
    $("calYear").textContent = d.getFullYear();
    $("calMonth").textContent = monthName(d.getMonth());
    $("calDay").textContent = d.getDate();
    // 달력 버튼 안에 작게 요일 (일요일은 빨강)
    $("calWd").textContent = wd(d.getDay());
    $("calWd").classList.toggle("sun", d.getDay() === 0);
    $("datePick").value = S.date;
    $("calDesk").textContent = `${S.date} (${wd(d.getDay())})`;
    $("calBtn").setAttribute("aria-label", L(`달력 열기, 지금 ${label(S.date)}`, `Open calendar, now ${label(S.date)}`));

    // 맨 앞은 늘 "오늘" 버튼, 그 뒤로 최근 모임 날짜 (오늘은 겹치지 않게 뺀다)
    const today = ymd(new Date());
    const dates = [...S.days.keys()].filter((d) => d !== today && hasAny(d)).sort().reverse().slice(0, S.recentShown);
    const box = $("recent");
    box.replaceChildren();
    const lab = document.createElement("span");
    lab.className = "label";
    lab.textContent = L("최근 모임", "Recent");
    const tb = document.createElement("button");
    tb.className = "today";
    tb.textContent = L("오늘", "Today");
    tb.setAttribute("aria-pressed", S.date === today);
    tb.addEventListener("click", () => setDate(today));
    box.append(lab, tb);
    // 이 팀에 기록이 없어도 줄은 그대로 두어, 팀을 바꿀 때 상단 높이가 들썩이지 않게 한다
    if (!dates.length) {
      if (hasAny(today)) return; // 오늘만 모임이 있으면 "오늘" 버튼으로 충분
      const none = document.createElement("span");
      none.className = "none";
      none.textContent = L("아직 기록 없음", "No meetings yet");
      box.append(none);
      return;
    }
    for (const d of dates) {
      const b = document.createElement("button");
      b.textContent = label(d, true);
      b.setAttribute("aria-pressed", d === S.date);
      b.addEventListener("click", () => setDate(d));
      box.append(b);
    }
  }

  function renderLineup() {
    // 경기 탭도 출석판과 같은 규칙: 기본 4경기, 기록이 있거나 + 로 늘린 경기까지
    const games = visibleGames();
    if (!games.includes(S.lineupGame)) { S.lineupGame = games[games.length - 1]; S.pickSlot = null; }
    const g = S.lineupGame;
    const { formation, slots, memo } = lineupOf(S.date, g);
    const spots = FORMATIONS[formation];

    const tabs = $("gameTabs");
    tabs.replaceChildren();
    for (const n of games) {
      const b = document.createElement("button");
      const filled = lineupOf(S.date, n).slots.filter(Boolean).length;
      b.setAttribute("aria-pressed", n === g);
      b.textContent = L(`${n}경기`, `Game ${n}`);
      if (filled) { const s = document.createElement("small"); s.textContent = `${filled}/11`; b.append(s); }
      b.addEventListener("click", () => { S.lineupGame = n; S.pickSlot = null; renderLineup(); });
      tabs.append(b);
    }
    const canAdd = games.length < GAMES.length;
    const canRemove = games.length > MIN_GAMES && games.length > usedGames();
    if (canAdd) {
      const add = document.createElement("button");
      add.type = "button";
      add.className = "tab-add";
      add.textContent = "+";
      add.title = L(`${games.length + 1}경기 추가`, `Add game ${games.length + 1}`);
      add.setAttribute("aria-label", add.title);
      add.addEventListener("click", () => {
        S.shownGames.set(shownKey(), games.length + 1);
        S.lineupGame = games.length + 1;
        S.pickSlot = null;
        renderAll();
      });
      tabs.append(add);
    }
    if (canRemove) {
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "tab-add minus";
      rm.textContent = "−";
      rm.title = L(`${games.length}경기 닫기`, `Hide game ${games.length}`);
      rm.setAttribute("aria-label", rm.title);
      rm.addEventListener("click", () => {
        S.shownGames.set(shownKey(), games.length - 1);
        S.pickSlot = null;
        renderAll();
      });
      tabs.append(rm);
    }
    tabs.style.setProperty("--tab-count", games.length + (canAdd ? 1 : 0) + (canRemove ? 1 : 0));

    const sel = $("formationSel");
    if (!sel.options.length) Object.keys(FORMATIONS).forEach((f) => sel.add(new Option(f, f)));
    sel.value = formation;
    // 상대팀 칸: 입력 중에는 덮어쓰지 않는다
    const oppIn = $("oppInput");
    if (document.activeElement !== oppIn) oppIn.value = lineupOf(S.date, g).opp;

    const field = $("field");
    field.querySelectorAll(".slot").forEach((el) => el.remove());
    spots.forEach(([pos, x, y], i) => {
      const mid = slots[i];
      const b = document.createElement("button");
      b.className = "slot" + (mid ? " filled" : "") + (isGuest(mid) ? " guest" : "") + (i === 0 ? " gk" : "") + ` role-${posRole(pos)}`;
      b.style.left = x + "%";
      b.style.top = y + "%";
      b.setAttribute("aria-pressed", S.pickSlot === i);
      b.setAttribute("aria-label", `${pos} ${mid ? memberName(mid) : L("비어 있음", "empty")}`);
      const dot = document.createElement("span");
      dot.className = "dot";
      dot.textContent = pos;
      const nm = document.createElement("span");
      nm.className = "nm";
      nm.textContent = mid ? memberName(mid) : L("선택", "Pick");
      b.append(dot, nm);
      if (mid && memo[mid]) {
        const mm = document.createElement("span");
        mm.className = "memo";
        mm.textContent = memo[mid];
        b.classList.add("has-memo");
        b.setAttribute("aria-label", `${b.getAttribute("aria-label")}, ${memo[mid]}`);
        b.append(mm);
      }
      const tap = () => {
        if (S.pickSlot !== i && guardPast()) return; // 지난 날짜는 잠금을 풀어야 회원을 고를 수 있다
        S.pickSlot = S.pickSlot === i ? null : i;
        renderLineup();
      };
      // 선수가 있는 자리는 길게 누르면 메모
      if (mid) bindPress(b, tap, () => openMemo(mid, pos));
      else b.addEventListener("click", tap);
      field.append(b);
    });

    const picker = $("picker");
    picker.replaceChildren();
    const picking = S.pickSlot !== null && S.pickSlot < spots.length;
    picker.classList.toggle("sheet", picking);
    // 휴대폰: 고르는 동안 구장을 맨 위로 올려 줄이고, 회원 목록과 한 화면에 보이게 한다
    const wasPicking = document.body.classList.contains("picking");
    document.body.classList.toggle("picking", picking);
    if (picking && !wasPicking && window.matchMedia("(max-width: 860px)").matches) window.scrollTo(0, 0);
    const sum = document.createElement("div");
    sum.className = "lineup-sum";
    const cntB = document.createElement("b");
    cntB.textContent = slots.filter(Boolean).length;
    sum.append(`${tn(S.team)} · ${L(`${g}경기`, `Game ${g}`)} · ${formation} · ${L("배치", "Placed")} `, cntB, L("/11명", "/11"));

    if (S.pickSlot === null || S.pickSlot >= spots.length) {
      S.pickSlot = null;
      const has = activeMembers().length > 0;
      const p = document.createElement(has ? "ul" : "div");
      p.className = "picker-empty" + (has ? " tips" : "");
      if (has) {
        // [동작, 결과] 한 줄에 하나씩
        const tips = [
          [L("동그라미 누르기", "Tap a circle"), L("회원 선택", "pick a member")],
          [L("회원 배치", "Place a member"), L("다음 빈 자리로 이동", "next empty spot")],
          [L("선수 길게 누르기", "Hold a player"), L("메모 입력", "add a note")],
        ];
        for (const [act, res] of tips) {
          const li = document.createElement("li");
          const b = document.createElement("b");
          b.textContent = act;
          li.append(b, ` → ${res}`);
          p.append(li);
        }
      } else {
        p.textContent = L("먼저 회원 관리에서 회원을 추가해 주세요.", "First add members in the Members tab.");
      }
      picker.append(sum, p);
      return;
    }

    const i = S.pickSlot;
    const cur = slots[i];
    const head = document.createElement("div");
    head.className = "picker-head";
    const title = document.createElement("b");
    title.textContent = L(`${spots[i][0]} 자리에 넣을 회원`, `Choose a member for ${spots[i][0]}`);
    const actions = document.createElement("div");
    actions.style.display = "flex";
    actions.style.gap = "6px";
    // 그날 출석체크한 회원만 보기 (켜고 끈 상태는 이 폰에 기억)
    const onlyIn = document.createElement("button");
    onlyIn.type = "button";
    onlyIn.className = "btn-ghost only-in";
    onlyIn.setAttribute("aria-pressed", S.pickOnlyIn);
    onlyIn.textContent = L("출석자만", "Checked in only");
    onlyIn.title = L("오늘 출석체크한 회원만 보여 줍니다", "Show only members checked in today");
    onlyIn.addEventListener("click", () => {
      S.pickOnlyIn = !S.pickOnlyIn;
      try { localStorage.setItem(PICK_ONLY_KEY, S.pickOnlyIn ? "1" : "0"); } catch (e) { /* 저장 불가 시 이번만 */ }
      renderLineup();
    });
    actions.append(onlyIn);
    if (cur) {
      const clr = document.createElement("button");
      clr.className = "btn-ghost";
      clr.textContent = L("자리 비우기", "Clear spot");
      clr.addEventListener("click", () => placeMember(i, null));
      actions.append(clr);
    }
    const close = document.createElement("button");
    close.className = "btn-ghost";
    close.textContent = L("닫기", "Close");
    close.addEventListener("click", () => { S.pickSlot = null; renderLineup(); });
    actions.append(close);
    head.append(title, actions);

    const list = document.createElement("div");
    list.className = "picker-list";
    const placedAt = new Map(slots.map((v, k) => [v, k]).filter(([v]) => v));
    // 최근 N번 모임(보고 있는 날짜까지, N은 설정에서 1~5) 중 한 번도 안 나온 회원은 구분선 아래로 보내고 흐리게
    const recentN = [...S.days.keys()].filter((d) => d <= S.date && hasAny(d)).sort().slice(-S.absentN);
    const cameRecently = (id) => recentN.some((d) => attendedDay(d, id));
    const order = (a, b) => (placedAt.has(a[0]) - placedAt.has(b[0])) || a[1].name.localeCompare(b[1].name, "ko");
    // 부상자는 맨 아래 따로 (이미 이 경기에 넣은 사람은 제외)
    const hurt = ([id]) => isInjured(id) && !placedAt.has(id);
    // "출석자만"이면 그날 출석체크한 회원과 이미 이 경기에 넣은 회원만
    const shown = activeMembers().filter(([id]) => !S.pickOnlyIn || attendedDay(S.date, id) || placedAt.has(id));
    const all = shown.filter((e) => !hurt(e));
    const injured = shown.filter(hurt);
    // 출석체크 방식이면 오늘 출석한 회원을 먼저, 미출석자는 구분선 아래로 (넣으면 출석도 함께 체크된다).
    // 경기별 방식이면 예전처럼 최근 N번 모임에 안 나온 회원을 아래로
    const dayMode = S.attMode === "day";
    const isRegular = dayMode ? (id) => attendedDay(S.date, id) || placedAt.has(id) : (id) => cameRecently(id) || placedAt.has(id);
    const split = dayMode || recentN.length;
    const regulars = split ? all.filter(([id]) => isRegular(id)) : all;
    const rare = split ? all.filter(([id]) => !isRegular(id)) : [];
    const members = [...regulars.sort(order), ...rare.sort(order), ...injured.sort(order)];
    // 맨 앞에 "+ 용병": 누를 때마다 이 자리에 용병을 한 명 넣는다 (출석·통계에는 안 들어감)
    {
      const b = document.createElement("button");
      const here = isGuest(cur);
      b.className = "pick guest" + (here ? " current" : "") + (here ? ` role-${posRole(spots[i][0])}` : "");
      b.textContent = here ? L("용병", "Guest") : L("+ 용병", "+ Guest");
      b.title = L("출석·통계에는 들어가지 않습니다", "Not counted in attendance or stats");
      if (here) { const s = document.createElement("small"); s.textContent = spots[i][0]; b.append(s); }
      b.addEventListener("click", () => {
        if (here) return;
        const free = GUEST_IDS.find((id) => !slots.includes(id));
        if (free) placeMember(i, free);
      });
      list.append(b);
    }
    for (const [id, m] of members) {
      if (rare.length && id === rare[0][0]) {
        const hr = document.createElement("div");
        hr.className = "pick-divider";
        hr.textContent = dayMode ? L("미출석", "Not checked in")
          : L(`최근 ${recentN.length}번 모임 불참`, recentN.length === 1 ? "Missed the last meeting" : `Missed the last ${recentN.length} meetings`);
        list.append(hr);
      }
      if (injured.length && id === injured[0][0]) {
        const hr = document.createElement("div");
        hr.className = "pick-divider injured";
        hr.textContent = L("부상", "Injured");
        list.append(hr);
      }
      const b = document.createElement("button");
      const at = placedAt.get(id);
      // 이미 넣은 회원은 그 포지션 색(컬러 설정일 때), 지금 자리의 회원은 이 자리 포지션 색
      const role = id === cur ? posRole(spots[i][0]) : at !== undefined ? posRole(spots[at][0]) : null;
      b.className = "pick" + (id === cur ? " current" : at !== undefined ? " placed" : "") + (role ? ` role-${role}` : "")
        + (rare.some(([rid]) => rid === id) ? " rare" : "") + (injured.some(([iid]) => iid === id) ? " injured" : "");
      b.textContent = m.name;
      // 이미 넣은 회원은 그 포지션 이름을 옆에 (지금 고르는 자리의 회원도 그 자리 이름을)
      if (at !== undefined) {
        const s = document.createElement("small");
        s.textContent = spots[at][0];
        b.append(s);
        if (id !== cur) b.title = L(`${spots[at][0]}에서 이 자리로 옮깁니다`, `Moves from ${spots[at][0]} to this spot`);
      }
      b.addEventListener("click", () => { if (id !== cur) placeMember(i, id); });
      list.append(b);
    }
    if (!members.length) {
      const p = document.createElement("div");
      p.className = "picker-empty";
      p.textContent = S.pickOnlyIn && activeMembers().length
        ? L("오늘 출석체크한 회원이 없습니다. '출석자만'을 다시 누르면 모든 회원이 보입니다.", "No one is checked in today. Tap 'Checked in only' again to see all members.")
        : L("등록된 회원이 없습니다. 회원 관리에서 회원을 추가해 주세요.", "No members yet. Add members in the Members tab.");
      list.append(p);
    }
    picker.append(sum, head, list);
  }

  // 한 경기의 이 팀 출석을 모두 해제 (그 경기 포지션 배치에서도 빠진다)
  function clearGame(g, key) {
    if (guardPast()) return;
    if (S.confirmClearGame !== key) {
      S.confirmClearGame = key;
      renderGrid();
      setTimeout(() => { if (S.confirmClearGame === key) { S.confirmClearGame = null; renderGrid(); } }, 3000);
      return;
    }
    S.confirmClearGame = null;
    const date = S.date, team = S.team;
    write(() => dbClearTeamGame(date, team, g), (n) => L(`${g}경기 출전 ${n}명을 초기화했습니다.`, `Cleared ${n} check-ins for game ${g}.`));
  }

  // 출석판에 보이는 경기 수: 기본 4경기, 직접 늘리거나 줄인 수 (2~6), 기록이 있는 경기는 항상 보인다
  const BASE_GAMES = 4;
  const MIN_GAMES = 2; // − 버튼으로 2경기까지 줄일 수 있다
  function shownKey() { return `${S.date}|${S.team}`; }
  function usedGames() {
    const ids = teamMembers(true).map(([id]) => id);
    let max = 0;
    for (const g of GAMES) {
      if (ids.some((id) => attended(S.date, id, g)) || lineupOf(S.date, g).slots.some(Boolean)) max = g;
    }
    return max;
  }
  function visibleGames() {
    const n = Math.max(MIN_GAMES, usedGames(), S.shownGames.get(shownKey()) ?? BASE_GAMES);
    return GAMES.slice(0, Math.min(n, GAMES.length));
  }

  // ---------- 출석 방식: "game" = 경기별 출석체크(경기마다), "day" = 출석체크(그날 한 칸) ----------
  const ATTMODE_KEY = "soccer-local-attmode";
  const PICK_ONLY_KEY = "soccer-local-pickonlyin";
  // 그날 왔는지 (한 경기라도 뛰었거나 출석만)
  function attendedDay(date, mid) { return GAMES.some((g) => attended(date, mid, g)) || isInOnly(date, mid); }
  function setAttMode(v) {
    S.attMode = v === "day" ? "day" : "game";
    try { localStorage.setItem(ATTMODE_KEY, S.attMode); } catch (e) { /* 저장 불가 시 이번만 적용 */ }
    renderAll();
  }
  function renderAttMode() {
    const day = S.attMode === "day";
    document.querySelectorAll("#attModeSeg [data-attmode]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.attmode === S.attMode));
    $("attTitle").textContent = day ? L("출석 체크", "Attendance") : L("경기별 출석 체크", "Attendance by game");
    // 위 달력에서 고른 날짜 (출석·포지션이 이 날짜에 저장된다): 출석·포지션 제목과 명단 붙여넣기 창에 보여 준다
    const d = parseYmd(S.date);
    const dateText = L(`경기 날짜 : ${d.getMonth() + 1}월 ${d.getDate()}일`, `Date: ${MON_EN[d.getMonth()]} ${d.getDate()}`);
    document.querySelectorAll(".game-date").forEach((el) => { el.textContent = dateText; });
    $("attNote").textContent = day
      ? L("이름 옆 동그라미를 누르면 오늘 출석으로 표시됩니다", "Tap the circle to mark that member present today")
      : L("동그라미를 누르면 해당 경기 출전으로 표시됩니다", "Tap a circle to mark that member present for the game");
    // 경기별 출석체크: 표 아래에 교체(길게 누르기) 안내를 늘 보여 준다 (회원이 없으면 숨김)
    $("attSubTip").hidden = day || !activeMembers().length;
    $("attInTip").hidden = $("attSubTip").hidden;
  }
  // 출석체크 칸: 켜면 1경기 출석으로 기록하고, 끄면 그날 모든 경기 출석을 지운다 (포지션에서도 빠진다)
  function toggleDay(mid) {
    return attendedDay(S.date, mid) ? setGames(mid, GAMES, false) : setGames(mid, [1], true);
  }

  function renderDayGrid() {
    const list = activeMembers();
    // 그림 저장처럼 회원이 6명 이상이면 두 줄(왼쪽·오른쪽)로: 왼쪽에 앞 절반, 오른쪽에 뒤 절반
    const two = list.length >= 6;
    $("attTable").dataset.games = two ? "day2" : "day";
    const count = list.filter(([id]) => attendedDay(S.date, id)).length;
    const head = document.createElement("tr");
    // 두 줄이면 출석 인원은 한 칸으로 합쳐 표 전체 위에 한 번만 (출석 n / 전체 m명)
    head.innerHTML = two
      ? `<th class="day-all" colspan="4">${L("출석", "In")} <span class="cnt num">${count}</span> <span class="of">/ ${L(`${list.length}명`, list.length)}</span></th>`
      : `<th class="name">${L("이름", "Name")}</th><th><span class="day-head">${L("출석", "In")}<span class="cnt num">${count}</span></span></th>`;
    $("attHead").replaceChildren(head);
    const body = $("attBody");
    body.replaceChildren();
    const empty = $("attEmpty");
    if (!list.length) {
      empty.hidden = false;
      $("emptyTitle").textContent = S.mode === "live" ? L(`${tn(S.team)}에 등록된 회원이 없습니다`, `${tn(S.team)} has no members yet`)
        : S.mode === "loading" ? L("기록을 불러오는 중입니다", "Loading records") : L("기록을 불러오지 못했습니다", "Couldn't load records");
      $("emptyText").textContent = S.mode === "live" ? L("회원 탭에서 이름을 추가하면 출석판이 생깁니다.", "Add names in the Members tab to create the attendance board.") : "";
      $("emptyAdd").hidden = S.mode !== "live";
      return;
    }
    empty.hidden = true;
    const per = two ? Math.ceil(list.length / 2) : list.length;
    for (let r = 0; r < per; r++) {
      const tr = document.createElement("tr");
      tr.append(...dayCells(list[r]));
      if (two) {
        if (list[r + per]) tr.append(...dayCells(list[r + per]));
        else tr.append(document.createElement("td"), document.createElement("td")); // 홀수 명이면 오른쪽 마지막 칸은 비운다
      }
      body.append(tr);
    }
  }
  // 출석체크 한 사람 몫의 칸 두 개 (이름, 출석 동그라미)
  function dayCells([id, m]) {
    const tdName = document.createElement("td");
    tdName.className = "name";
    const nm = document.createElement("span");
    nm.className = "nm-main";
    nm.textContent = m.name;
    nm.title = m.name;
    if (isInjured(id)) {
      tdName.classList.add("injured");
      const tag = document.createElement("span");
      tag.className = "inj-tag";
      tag.textContent = L("부상", "Inj.");
      nm.append(tag);
    }
    tdName.append(nm);
    const td = document.createElement("td");
    const b = document.createElement("button");
    const on = attendedDay(S.date, id);
    // 출석체크 칸은 포지션에 들어갔어도 늘 축구공으로 (포지션은 포지션 화면에서). "출석만"인 회원도 똑같이 보인다
    b.className = "cell";
    b.textContent = "";
    b.setAttribute("aria-pressed", on);
    b.setAttribute("aria-label", L(`${m.name} ${on ? "출석" : "미출석"}`, `${m.name} ${on ? "present" : "absent"}`));
    b.addEventListener("click", () => toggleDay(id));
    td.append(b);
    return [tdName, td];
  }

  function renderGrid() {
    renderAttMode();
    if (S.attMode === "day") return renderDayGrid();
    const list = activeMembers();
    const games = visibleGames();
    // 보이는 경기 수에 따라 출석 칸 크기를 바꾼다 (4경기면 크게, 6경기면 화면에 맞게)
    $("attTable").dataset.games = games.length;
    const counts = games.map((g) => list.filter(([id]) => attended(S.date, id, g)).length);
    const canAdd = games.length < GAMES.length;
    const canRemove = games.length > MIN_GAMES && games.length > usedGames();
    const head = document.createElement("tr");
    // 영어는 칸이 좁아 "G1"처럼 줄여 쓴다
    head.innerHTML = `<th class="name">${L("이름", "Name")}</th>${games.map((g, i) =>
      `<th>${L(`${g}경기`, `G${g}`)}<span class="cnt num">${counts[i]}</span></th>`).join("")}`;
    // 경기별 출석 초기화: 체크된 사람이 있을 때만 작게 표시, 한 번 더 눌러야 실행
    games.forEach((g, i) => {
      if (!counts[i]) {
        // 체크가 없는 경기는 같은 높이의 빈 자리만 둔다 (경기 이름 줄이 어긋나지 않게)
        const ph = document.createElement("span");
        ph.className = "game-reset ph";
        ph.setAttribute("aria-hidden", "true");
        ph.textContent = L("초기화", "Clear");
        head.children[i + 1].prepend(ph);
        return;
      }
      const key = `${shownKey()}|g${g}`;
      const confirming = S.confirmClearGame === key;
      const b = document.createElement("button");
      b.type = "button";
      b.className = "game-reset" + (confirming ? " confirm" : "");
      b.textContent = confirming ? L("확인", "OK") : L("초기화", "Clear");
      b.title = L(`${g}경기 출전 모두 해제`, `Uncheck everyone in game ${g}`);
      b.setAttribute("aria-label", confirming ? L(`${g}경기 출전 초기화 확인`, `Confirm clearing game ${g}`) : L(`${g}경기 출전 초기화`, `Clear game ${g}`));
      b.addEventListener("click", () => clearGame(g, key));
      head.children[i + 1].prepend(b);
    });
    if (canAdd || canRemove) {
      const th = document.createElement("th");
      th.className = "add-col";
      if (canAdd) {
        const add = document.createElement("button");
        add.type = "button";
        add.className = "game-add";
        add.textContent = "+";
        add.title = L(`${games.length + 1}경기 추가`, `Add game ${games.length + 1}`);
        add.setAttribute("aria-label", add.title);
        add.addEventListener("click", () => {
          S.shownGames.set(shownKey(), games.length + 1);
          renderAll();
        });
        th.append(add);
      }
      if (canRemove) {
        const rm = document.createElement("button");
        rm.type = "button";
        rm.className = "game-add minus";
        rm.textContent = "−";
        rm.title = L(`${games.length}경기 칸 닫기`, `Hide game ${games.length} column`);
        rm.setAttribute("aria-label", rm.title);
        rm.addEventListener("click", () => {
          S.shownGames.set(shownKey(), games.length - 1);
          renderAll();
        });
        th.append(rm);
      }
      head.append(th);
    }
    $("attHead").replaceChildren(head);

    const body = $("attBody");
    body.replaceChildren();
    const empty = $("attEmpty");
    if (S.mode !== "live" && !list.length) {
      empty.hidden = false;
      $("emptyTitle").textContent = S.mode === "loading" ? L("기록을 불러오는 중입니다", "Loading records") : L("기록을 불러오지 못했습니다", "Couldn't load records");
      $("emptyText").textContent = "";
      $("emptyAdd").hidden = true;
      return;
    }
    if (!list.length) {
      empty.hidden = false;
      $("emptyTitle").textContent = L(`${tn(S.team)}에 등록된 회원이 없습니다`, `${tn(S.team)} has no members yet`);
      $("emptyText").textContent = L("회원 탭에서 이름을 추가하면 이 팀의 경기별 출석판이 생깁니다.", "Add names in the Members tab to create this team's attendance board.");
      $("emptyAdd").hidden = false;
      return;
    }
    empty.hidden = true;

    for (const [id, m] of list) {
      const tr = document.createElement("tr");
      const n = GAMES.filter((g) => attended(S.date, id, g)).length;

      // 이름 한 줄 + 아래 작은 줄("출석만" 버튼)로 줄 높이를 줄인다
      const tdName = document.createElement("td");
      tdName.className = "name";
      const nm = document.createElement("span");
      nm.className = "nm-main";
      nm.textContent = m.name;
      nm.title = m.name;
      // 부상 중이면 이름을 흐리게 하고 옆에 "부상" 표시
      if (isInjured(id)) {
        tr.classList.add("injured");
        const tag = document.createElement("span");
        tag.className = "inj-tag";
        tag.textContent = L("부상", "Inj.");
        nm.append(tag);
        nm.title = `${m.name} (${L("부상", "injured")})`;
      }
      const sub = document.createElement("span");
      sub.className = "sub";
      // 몇 경기 나왔는지는 동그라미로 보이므로, 아래 줄에는 "출석만" 버튼만 둔다
      sub.title = n ? L(`${n}경기 출전`, `Played ${n} game${n === 1 ? "" : "s"}`) : L("불참", "Absent");
      // "출석만": 왔지만 뛰지 않은 회원 표시/해제. 뛴 기록이 있는 회원은 흐리게 (누르면 안내)
      const only = document.createElement("button");
      only.type = "button";
      only.className = "all-link only-btn" + (hasPlayRecord(S.date, id) ? " off" : "");
      only.textContent = L("출석만", "Here only");
      only.setAttribute("aria-pressed", isInOnly(S.date, id));
      only.setAttribute("aria-label", L(`${m.name} 출석만 (경기는 안 뜀)`, `${m.name} attended only (didn't play)`));
      only.addEventListener("click", () => toggleInOnly(id));
      sub.append(only);
      tdName.append(nm, sub);
      tr.append(tdName);

      for (const g of games) {
        const td = document.createElement("td");
        const b = document.createElement("button");
        const on = attended(S.date, id, g);
        // 교체로 들어온 경기는 "교체", 포지션에 들어간 경기는 포지션 이름, 체크만 한 경기는 축구공 그림
        const sub = on && isSub(S.date, id, g);
        const pos = on && !sub ? posLabel(S.date, id, g) : null;
        b.className = "cell" + (sub ? " sub" : pos ? ` pos role-${posRole(pos)}` : "");
        b.textContent = sub ? L("교체", "Sub") : on ? pos || "" : g;
        b.setAttribute("aria-pressed", on);
        b.setAttribute("aria-label", L(`${m.name} ${g}경기 ${sub ? "교체 출전" : on ? "출전" + (pos ? ` ${pos}` : "") : "미출전"}`,
          `${m.name} game ${g} ${sub ? "present as sub" : on ? "present" + (pos ? ` ${pos}` : "") : "absent"}`));
        b.title = L("길게 누르면 교체 표시", "Press and hold to mark as sub");
        bindCellPress(b, id, g);
        td.append(b);
        tr.append(td);
      }
      if (canAdd || canRemove) tr.append(document.createElement("td"));

      body.append(tr);
    }
  }

  function dayRoster(date) {
    const ids = teamMembers(true).map(([id]) => id);
    // 요약도 출석판과 같은 경기만: 기본 4경기, 기록이 있거나 + 로 늘린 경기까지
    const shown = date === S.date ? visibleGames() : GAMES;
    const games = shown.map((g) => ({
      g,
      people: ids.filter((id) => attended(date, id, g)).map(memberName).sort((a, b) => a.localeCompare(b, "ko")),
    }));
    const people = new Set();
    games.forEach(({ people: p }) => p.forEach((n) => people.add(n)));
    // 출석만 한 사람 (출석 인원에는 넣고 경기 명단에는 넣지 않는다)
    const only = ids.filter((id) => isInOnly(date, id)).map(memberName).sort((a, b) => a.localeCompare(b, "ko"));
    only.forEach((n) => people.add(n));
    return { games, people, only };
  }

  function renderSide() {
    const { games, people, only } = dayRoster(S.date);
    $("sumDate").textContent = label(S.date);
    $("tPeople").textContent = people.size;
    $("tGames").textContent = games.filter((x) => x.people.length).length;
    renderDeleteDay(people.size);
    $("moveDayBtn").hidden = !(hasAny(S.date) || teamHasLineup(S.date));

    const r = $("roster");
    r.replaceChildren();
    // 이 팀에 그날 출석 기록이 하나도 없으면 안내만 보여 주고 복사 버튼은 끈다
    const empty = people.size === 0;
    const copy = $("copyBtn");
    copy.disabled = empty || S.mode !== "live";
    copy.title = empty ? L("이날 기록이 없어 복사할 명단이 없습니다", "No records on this day to copy") : "";
    if (empty) {
      $("copyFallback").hidden = true;
      const msg = document.createElement("div");
      msg.className = "roster-empty";
      const strong = document.createElement("strong");
      strong.textContent = L("아직 기록 없음", "No records yet");
      const sub = document.createElement("span");
      sub.textContent = S.mode === "live"
        ? L(`${label(S.date, true)} ${tn(S.team)}의 출석 기록이 아직 없습니다. 출석 탭에서 체크하면 여기에 경기별 명단이 나옵니다.`,
            `No attendance for ${tn(S.team)} on ${label(S.date, true)} yet. Check people in the Attendance tab to see each game's roster here.`)
        : L("기록을 불러오는 중입니다.", "Loading records.");
      msg.append(strong, sub);
      r.append(msg);
      return;
    }
    for (const { g, people: p } of games) {
      const div = document.createElement("div");
      const gs = document.createElement("span");
      gs.className = "g";
      gs.textContent = L(`${g}경기 ${p.length}명`, `Game ${g} · ${p.length}`);
      const txt = document.createElement("span");
      if (p.length) txt.textContent = p.join(", ");
      else { txt.textContent = L("기록 없음", "No records"); txt.className = "none"; }
      div.append(gs, " ", txt);
      r.append(div);
    }
    if (only.length) {
      const div = document.createElement("div");
      const gs = document.createElement("span");
      gs.className = "g";
      gs.textContent = L(`출석만 ${only.length}명`, `Attended only · ${only.length}`);
      const txt = document.createElement("span");
      txt.textContent = only.join(", ");
      div.append(gs, " ", txt);
      r.append(div);
    }
    // 맨 아래: 이날 오지 않은 회원 (명단에서 뺀 회원 제외)
    const absent = activeMembers().filter(([id]) => !attendedDay(S.date, id)).map(([, m]) => m.name);
    const ab = document.createElement("div");
    ab.className = "absent";
    const as = document.createElement("span");
    as.className = "g";
    as.textContent = L(`불참 ${absent.length}명`, `Absent · ${absent.length}`);
    const at = document.createElement("span");
    if (absent.length) at.textContent = absent.join(", ");
    else { at.textContent = L("없음", "None"); at.className = "none"; }
    ab.append(as, " ", at);
    r.append(ab);
  }

  // ---------- 날짜 기록 삭제 (선택한 날짜, 지금 팀만) ----------
  function teamHasLineup(date) {
    return lineupFilled(S.days.get(date)?.lineup?.[S.team] || {});
  }

  function renderDeleteDay(peopleCount) {
    const btn = $("deleteDayBtn");
    const key = shownKey();
    const has = hasAny(S.date) || teamHasLineup(S.date);
    btn.disabled = !has;
    if (!has) {
      if (S.confirmDeleteDay === key) S.confirmDeleteDay = null;
      btn.classList.remove("confirm");
      btn.textContent = L("이 날짜에 지울 기록이 없습니다", "Nothing to delete on this date");
      return;
    }
    const confirming = S.confirmDeleteDay === key;
    btn.classList.toggle("confirm", confirming);
    if (!confirming) {
      btn.textContent = L(`${label(S.date, true)} ${tn(S.team)} 기록 삭제`, `Delete ${tn(S.team)} records for ${label(S.date, true)}`);
      return;
    }
    // 확인 중: "정말 삭제할까요?" + 남은 시간 (한 번 더 누르면 삭제, 시간이 지나면 취소)
    const left = document.createElement("span");
    left.className = "left num";
    left.textContent = deleteDayLeft();
    btn.replaceChildren(L("정말 삭제할까요?", "Really delete?"), " ", left);
  }
  function deleteDayLeft() {
    const s = Math.max(0, Math.ceil((S.deleteDayEnd - Date.now()) / 1000));
    return L(`${s}초 남음`, `${s}s left`);
  }

  let deleteDayTick = null;
  function deleteDay() {
    if (guardPast()) return;
    const key = shownKey();
    if (S.confirmDeleteDay !== key) {
      S.confirmDeleteDay = key;
      S.deleteDayEnd = Date.now() + 4000;
      renderSide();
      clearInterval(deleteDayTick);
      deleteDayTick = setInterval(() => {
        if (S.confirmDeleteDay !== key || Date.now() >= S.deleteDayEnd) {
          clearInterval(deleteDayTick);
          if (S.confirmDeleteDay === key) { S.confirmDeleteDay = null; renderSide(); }
          return;
        }
        const el = $("deleteDayBtn").querySelector(".left");
        if (el) el.textContent = deleteDayLeft();
      }, 200);
      return;
    }
    clearInterval(deleteDayTick);
    S.confirmDeleteDay = null;
    const date = S.date, team = S.team, when = label(date, true);
    write(() => {
      dbDeleteTeamDay(date, team);
      S.shownGames.delete(`${date}|${team}`);
    }, L(`${when} ${tn(team)} 기록을 삭제했습니다.`, `Deleted ${tn(team)} records for ${when}.`));
  }

  function rosterText() {
    const { games, people, only } = dayRoster(S.date);
    const lines = [L(`[${label(S.date, true)} ${tn(S.team)} 출석]`, `[${tn(S.team)} attendance ${label(S.date, true)}]`)];
    for (const { g, people: p } of games) if (p.length) lines.push(L(`${g}경기 (${p.length}명): ${p.join(", ")}`, `Game ${g} (${p.length}): ${p.join(", ")}`));
    if (only.length) lines.push(L(`출석만 (${only.length}명): ${only.join(", ")}`, `Attended only (${only.length}): ${only.join(", ")}`));
    lines.push(L(`총 출석 ${people.size}명`, `Total present: ${people.size}`));
    return lines.join("\n");
  }

  // ---------- 통계: 팀별 탭으로 나눈 날짜별 출석자 명단을 엑셀(.xlsx)로 내보내기 ----------
  const PERIOD_LABEL = { month: "최근1개월", "3m": "최근3개월", year: "올해", all: "전체" };
  const PERIOD_LABEL_EN = { month: "last-month", "3m": "last-3-months", year: "this-year", all: "all" };
  let xlsxLoading = null;
  function loadXlsx() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    xlsxLoading ||= new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "xlsx.full.min.js?v=1"; // 외부 CDN 대신 이 폴더에 둔 SheetJS 0.18.5 (오프라인 동작, 외부 코드 실행 방지)
      s.onload = () => (window.XLSX ? resolve(window.XLSX) : reject(new Error("xlsx")));
      s.onerror = () => { xlsxLoading = null; reject(new Error("xlsx")); };
      document.head.append(s);
    });
    return xlsxLoading;
  }

  // 팀 한 개의 시트 내용: [날짜, 인원, 출석자 명단] (그날 온 사람, 출석만 포함, 이름순)
  function teamExportRows(team) {
    const ids = [...S.members.entries()].filter(([, m]) => m.team === team).map(([id]) => id);
    const rows = [];
    for (const d of [...S.days.keys()].filter(inPeriod).sort()) {
      const names = ids.filter((id) => attendedDay(d, id))
        .map(memberName).sort((a, b) => a.localeCompare(b, "ko"));
      if (!names.length) continue;
      const day = parseYmd(d);
      rows.push([`${d} (${wd(day.getDay())})`, names.length, names.join(", ")]);
    }
    return rows;
  }

  async function exportAttendance() {
    const btn = $("exportBtn");
    if (S.mode !== "live") { toast(L("기록을 불러온 뒤에 다시 눌러 주세요.", "Please try again after records load.")); return; }
    btn.disabled = true;
    try {
      const XLSX = await loadXlsx();
      const wb = XLSX.utils.book_new();
      let total = 0;
      const used = new Set();
      for (const [t] of activeTeams()) {
        const rows = teamExportRows(t);
        total += rows.length;
        const ws = XLSX.utils.aoa_to_sheet([L(["날짜", "인원", "출석자 명단"], ["Date", "Count", "Attendees"]),
          ...(rows.length ? rows : [[L("(이 기간 기록 없음)", "(no records in this period)"), "", ""]])]);
        ws["!cols"] = [{ wch: 16 }, { wch: 6 }, { wch: 80 }];
        // 시트 이름: 엑셀 규칙(31자, 금지 문자) 맞추고 겹치지 않게
        let name = tn(t).replace(/[\\/?*[\]:]/g, " ").slice(0, 31).trim() || t;
        while (used.has(name)) name = (name.slice(0, 28) + "_" + used.size);
        used.add(name);
        XLSX.utils.book_append_sheet(wb, ws, name);
      }
      if (!total) { toast(L("이 기간에는 내보낼 출석 기록이 없습니다.", "No attendance records to export in this period.")); return; }
      const out = XLSX.write(wb, { bookType: "xlsx", type: "array" });
      const blob = new Blob([out], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const span = S.period === "range" ? `${S.rangeFrom}~${S.rangeTo}` : (lang === "ko" ? PERIOD_LABEL : PERIOD_LABEL_EN)[S.period] || "";
      const file = `${L("출석명단", "attendance")}_${span}_${ymd(new Date())}.xlsx`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = file;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast(L(`${file} 파일을 저장했습니다. 휴대폰은 '다운로드' 폴더에서 찾을 수 있습니다.`, `Saved ${file}. On a phone, look in the Downloads folder.`));
    } catch (e) {
      toast(L("엑셀 파일을 만들지 못했습니다. 잠시 후 다시 눌러 주세요.", "Couldn't create the Excel file. Please try again shortly."));
    } finally {
      btn.disabled = false;
    }
  }

  function inPeriod(date) {
    const today = new Date();
    const d = parseYmd(date);
    if (S.period === "all") return true;
    if (S.period === "year") return d.getFullYear() === today.getFullYear();
    if (S.period === "month") return d >= monthBefore(today); // 최근 1개월 (한 달 전 같은 날부터)
    if (S.period === "3m") return d >= new Date(today.getFullYear(), today.getMonth() - 2, 1);
    if (S.period === "range") return date >= S.rangeFrom && date <= S.rangeTo;
    return true;
  }

  // ---------- 경기별 출전 (최근 1개월) ----------
  // 그날 이 팀이 '경기별 출석체크'로 기록했는지: 2경기 이상 체크했거나 교체 표시가 있으면 경기별 기록으로 본다.
  // (출석체크 방식은 1경기 칸 하나에만 기록하므로 구분된다)
  function isGameDay(date, ids) {
    if (S.days.get(date)?.byGame?.[S.team]) return true; // 경기별 출석체크 화면에서 입력한 날
    // "출석만"은 경기별 출석체크에서만 누르므로, 있으면 나머지는 뛴 것으로 정리한 날이다
    if (ids.some((id) => isInOnly(date, id))) return true;
    // 표시가 없는 예전 기록은 기록 모양으로 짐작한다
    return ids.some((id) => GAMES.some((g) => (g > 1 && attended(date, id, g)) || isSub(date, id, g)));
  }
  function renderGameStats() {
    const panel = $("gameStatsPanel");
    const today = new Date();
    const from = ymd(monthBefore(today)); // 한 달 전 같은 날부터
    // 끝은 정하지 않는다: 미리 입력한 앞으로의 모임 날짜도 위 출석 통계처럼 함께 보인다
    // 명단에서 뺀 회원 기록도 그날 진행 경기 수에는 넣는다 (표에는 지금 명단만)
    const allIds = teamMembers(true).map(([id]) => id);
    const dates = [...S.days.keys()].filter((d) => d >= from && isGameDay(d, allIds)).sort();
    panel.hidden = !dates.length;
    if (!dates.length) return;

    // 날짜별 진행 경기 = 이 팀에서 한 명이라도 뛴 경기 수
    const held = new Map(dates.map((d) => [d, GAMES.filter((g) => allIds.some((id) => attended(d, id, g))).length]));
    const totalHeld = dates.reduce((n, d) => n + held.get(d), 0);
    const members = activeMembers();
    const rows = members.map(([id, m]) => {
      const cells = dates.map((d) => {
        const played = GAMES.filter((g) => attended(d, id, g)).length;
        const subs = GAMES.filter((g) => isSub(d, id, g)).length;
        return { played, subs, only: isInOnly(d, id) };
      });
      return {
        id, name: m.name, cells,
        games: cells.reduce((n, c) => n + c.played, 0),
        subs: cells.reduce((n, c) => n + c.subs, 0),
      };
    }).sort((a, b) => b.games - a.games || a.subs - b.subs || a.name.localeCompare(b.name, "ko"));
    if (S.gsSort === "name") rows.sort((a, b) => a.name.localeCompare(b.name, "ko"));

    // 제목의 "최근 1개월" 오른쪽: 이 기간 진행 경기 수
    $("gsHeld").textContent = L(`· 진행 ${totalHeld}경기`, `· ${totalHeld} game${totalHeld === 1 ? "" : "s"}`);

    const head = document.createElement("tr");
    head.innerHTML = `<th class="nm">${L("이름", "Name")}</th>` + dates.map((d) => {
      const dt = parseYmd(d);
      return `<th class="d" title="${label(d, true)}"><b class="num">${dt.getMonth() + 1}/${dt.getDate()}</b><small>${L(`${held.get(d)}경기`, `${held.get(d)}G`)}</small></th>`;
    }).join("") + `<th class="r">${L("출전", "Games")}</th><th class="r">${L("교체", "Subs")}</th><th class="rt">${L("출전률", "Rate")}</th>`;
    $("gameStatsHead").replaceChildren(head);

    const body = $("gameStatsBody");
    body.replaceChildren();
    if (!rows.length) {
      const tr = document.createElement("tr");
      tr.innerHTML = `<td class="muted empty-cell" colspan="${dates.length + 4}">${L("회원이 없습니다.", "No members.")}</td>`;
      body.append(tr);
      return;
    }
    for (const r of rows) {
      const tr = document.createElement("tr");
      const nm = document.createElement("td");
      nm.className = "nm";
      nm.textContent = r.name;
      tr.append(nm);
      r.cells.forEach((c, i) => {
        const d = dates[i];
        const h = held.get(d) || 1;
        const td = document.createElement("td");
        td.className = "c num" + (c.only ? " only" : "");
        // 그날 진행 경기 중 뛴 비율로 칸 색 진하기 (0~4단계)
        td.dataset.lv = c.played ? String(Math.max(1, Math.min(4, Math.round((c.played / h) * 4)))) : "0";
        td.innerHTML = c.played ? `${c.played}${c.subs ? '<i class="sub-dot"></i>' : ""}` : c.only ? "-" : "·"; // 출석만은 회색 칸에 "-", 불참은 "·"
        td.title = `${label(d, true)} ${c.played
          ? L(`${c.played}/${held.get(d)}경기${c.subs ? ` (교체 ${c.subs})` : ""}`, `${c.played}/${held.get(d)} games${c.subs ? ` (${c.subs} as sub)` : ""}`)
          : c.only ? L("출석만", "attended only") : L("불참", "absent")}`;
        tr.append(td);
      });
      const pct = totalHeld ? Math.round((r.games / totalHeld) * 100) : 0;
      const tail = document.createElement("template");
      tail.innerHTML = `<td class="r num"><b>${r.games}</b><span class="of">/${totalHeld}</span></td><td class="r num">${r.subs || "-"}</td>
        <td class="rt"><div class="rate"><div class="bar" data-lv="${pct >= 70 ? "hi" : pct >= 40 ? "mid" : "lo"}"><i style="width:${pct}%"></i></div><em>${pct}%</em></div></td>`;
      tr.append(tail.content);
      body.append(tr);
    }
  }

  // 출석 통계 · 경기별 출전 접기/펼치기 버튼 글자 (처음에는 접힘, 앱을 다시 열면 다시 접힌다)
  function renderFolds() {
    document.querySelectorAll(".foldable").forEach((sec) => {
      const open = !sec.classList.contains("folded");
      const b = sec.querySelector(".fold-btn");
      b.setAttribute("aria-expanded", open);
      b.textContent = open ? L("접기", "Collapse") : L("펼치기", "Expand");
    });
  }
  function toggleFold(sec) {
    sec.classList.toggle("folded");
    renderFolds();
  }

  function renderStats() {
    renderGameStats();
    renderFolds();
    const dates = [...S.days.keys()].filter((d) => inPeriod(d) && hasAny(d)).sort();
    const ids = activeMembers().map(([id]) => id);

    // 출석률 = 출석한 모임 날짜 수 ÷ 기간 중 팀의 전체 모임 날짜 수 (그날 한 경기라도 나오거나 출석만 해도 출석)
    const meetingDays = dates.length;
    const stat = new Map(ids.map((id) => [id, { games: 0, days: 0 }]));
    for (const d of dates) {
      for (const id of ids) {
        const n = GAMES.filter((g) => attended(d, id, g)).length;
        const s = stat.get(id);
        s.games += n;
        if (n || isInOnly(d, id)) s.days++;
      }
    }

    const rows = ids.map((id) => ({ id, name: S.members.get(id).name, ...stat.get(id) }))
      .sort((a, b) => b.days - a.days || b.games - a.games || a.name.localeCompare(b.name, "ko"));
    const body = $("rankBody");
    body.replaceChildren();
    if (!rows.length || !dates.length) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 5;
      td.className = "muted";
      td.style.textAlign = "center";
      td.style.padding = "18px 6px";
      td.textContent = rows.length ? L("이 기간에는 출석 기록이 없습니다.", "No attendance records in this period.")
        : L("회원을 추가하고 출석을 체크하면 순위가 여기에 표시됩니다.", "Add members and check attendance to see the rankings here.");
      tr.append(td);
      body.append(tr);
      return;
    }
    // 출석률순: # 는 출석률 순위(동점은 같은 순위). 이름순: # 는 1번부터 차례대로
    let pos = 0, prev = null;
    rows.forEach((r, i) => {
      if (r.days !== prev) { pos = i + 1; prev = r.days; }
      r.pos = pos;
    });
    const shown = S.rankSort === "name"
      ? [...rows].sort((a, b) => a.name.localeCompare(b.name, "ko"))
      : rows;
    const byName = S.rankSort === "name";
    shown.forEach((r, idx) => {
      const pct = meetingDays ? Math.round((r.days / meetingDays) * 100) : 0;
      const open = S.rankOpen === r.id;
      const tr = document.createElement("tr");
      const no = byName ? idx + 1 : r.pos;
      tr.className = (!byName && r.pos <= 3 && r.days > 0 ? "top " : "") + (open ? "open" : "");
      tr.innerHTML = `<td class="pos num">${no}</td><td class="nm"></td><td class="r num">${r.games}</td><td class="r num">${r.days}/${meetingDays}</td>
        <td><div class="rate"><div class="bar" data-lv="${pct >= 70 ? "hi" : pct >= 40 ? "mid" : "lo"}"><i style="width:${pct}%"></i></div><em>${pct}%</em></div></td>`;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "name-btn";
      btn.textContent = r.name;
      btn.title = L(`${r.name} 최근 모임 10번 보기`, `Show ${r.name}'s last 10 meetings`);
      btn.setAttribute("aria-expanded", open);
      btn.addEventListener("click", () => toggleRecentRow(tr, btn, r.id));
      tr.children[1].append(btn);
      body.append(tr);
      if (open) body.append(recentRow(r.id, recentTeamGames(10, r.id)));
    });
  }

  // 표를 다시 그리지 않고 누른 줄 아래만 펼치거나 닫는다.
  // 휴대폰에서 표 전체를 다시 그리면 화면이 맨 위로 튀던 문제를 막고, 누른 이름이 같은 자리에 머물게 한다
  function toggleRecentRow(tr, btn, mid) {
    const body = $("rankBody");
    const before = tr.getBoundingClientRect().top;
    const opening = S.rankOpen !== mid;
    body.querySelectorAll("tr.recent-row").forEach((x) => x.remove());
    body.querySelectorAll("tr.open").forEach((x) => x.classList.remove("open"));
    body.querySelectorAll('.name-btn[aria-expanded="true"]').forEach((x) => x.setAttribute("aria-expanded", "false"));
    S.rankOpen = opening ? mid : null;
    let detail = null;
    if (opening) {
      tr.classList.add("open");
      btn.setAttribute("aria-expanded", "true");
      detail = recentRow(mid, recentTeamGames(10, mid));
      tr.after(detail);
    }
    // 위쪽에서 닫힌 줄만큼 화면을 보정해 누른 이름이 제자리에 있게 한다
    const shift = tr.getBoundingClientRect().top - before;
    if (shift) window.scrollBy(0, shift);
    // 펼친 내용이 하단 탭에 가려지면 보이는 만큼만 살짝 올린다
    if (detail) {
      const bar = $("tabbar");
      const limit = bar && getComputedStyle(bar).display !== "none" ? bar.getBoundingClientRect().top : window.innerHeight;
      const over = detail.getBoundingClientRect().bottom - limit + 8;
      if (over > 0) window.scrollBy({ top: over, behavior: "smooth" });
    }
    btn.focus({ preventScroll: true });
  }

  // 이 팀의 최근 모임 날짜 n개 (팀에서 한 명이라도 출석한 날), 오래된 순.
  // mid를 주면 그 회원의 등록일 이후 모임만 (등록 전 모임은 불참으로 치지 않는다)
  function recentTeamGames(n, mid) {
    const since = mid ? memberSince(mid) : null;
    return [...S.days.keys()].filter((d) => hasAny(d) && (!since || d >= since)).sort().slice(-n);
  }
  // 회원 등록일 (YYYY-MM-DD, 이 폰의 날짜 기준). 예전 백업처럼 등록일이 없으면 null
  function memberSince(mid) {
    const made = S.members.get(mid)?.created_at;
    const d = made ? new Date(made) : null;
    return d && !isNaN(d) ? ymd(d) : null;
  }

  function recentRow(mid, dates) {
    const tr = document.createElement("tr");
    tr.className = "recent-row";
    const td = document.createElement("td");
    td.colSpan = 5;
    const wrap = document.createElement("div");
    wrap.className = "recent10";
    const strip = document.createElement("div");
    strip.className = "strip";
    let hit = 0;
    for (let i = 0; i < 10; i++) {
      const day = dates[i];
      const c = document.createElement("span");
      if (!day) {
        c.className = "c none";
        c.title = L("모임 기록 없음", "No meeting");
      } else {
        const played = GAMES.filter((g) => attended(day, mid, g)).length;
        const came = attendedDay(day, mid);
        if (came) hit++;
        const d = parseYmd(day);
        c.className = "c " + (came ? "in" : "out");
        const m = document.createElement("small");
        m.textContent = monthName(d.getMonth());
        const dd = document.createElement("b");
        dd.textContent = d.getDate();
        c.append(m, dd);
        c.title = `${label(day, true)} ${played ? L(`출석 (${played}경기 출전)`, `present (${played} game${played === 1 ? "" : "s"})`) : came ? L("출석만", "attended only") : L("불참", "absent")}`;
        c.setAttribute("aria-label", c.title);
      }
      strip.append(c);
    }
    const meta = document.createElement("div");
    meta.className = "meta";
    if (dates.length) {
      const range = document.createElement("span");
      range.textContent = `${label(dates[0], true)} → ${label(dates[dates.length - 1], true)}`;
      const sum = document.createElement("b");
      sum.textContent = L(`최근 모임 ${dates.length}번 중 ${hit}번 출석`, `Attended ${hit} of the last ${dates.length} meetings`);
      meta.append(sum, range);
    } else {
      meta.textContent = recentTeamGames(1).length
        ? L("등록한 뒤로 아직 모임 기록이 없습니다.", "No meetings since this member was added.")
        : L("아직 이 팀의 모임 기록이 없습니다.", "This team has no meetings yet.");
    }
    const legend = document.createElement("div");
    legend.className = "legend";
    legend.innerHTML = `<span><i class="c in"></i>${L("출석 (출석만 포함)", "Present (incl. attended only)")}</span><span><i class="c out"></i>${L("불참", "Absent")}</span>`;
    wrap.append(meta, strip, legend);
    td.append(wrap);
    tr.append(td);
    return tr;
  }

  // 경기별 출전 표 정렬 (출전률순 · 이름순)
  const GS_SORT_KEY = "soccer-local-gssort";
  function setGsSort(v) {
    S.gsSort = v === "name" ? "name" : "rate";
    document.querySelectorAll("#gsSort [data-sort]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.sort === S.gsSort));
    try { localStorage.setItem(GS_SORT_KEY, S.gsSort); } catch (e) { /* 저장 불가 시 무시 */ }
    renderGameStats();
  }

  function setRankSort(v) {
    S.rankSort = v === "name" ? "name" : "rate";
    document.querySelectorAll("#rankSort [data-sort]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.sort === S.rankSort));
    try { localStorage.setItem(SORT_KEY, S.rankSort); } catch (e) { /* 저장 불가 시 무시 */ }
    renderStats();
  }

  function confirmButton(text, confirmText, stateKey, id, onConfirm) {
    const b = document.createElement("button");
    const confirming = S[stateKey] === id;
    b.className = "row-btn" + (confirming || stateKey === "confirmPurge" ? " danger" : "");
    b.textContent = confirming ? confirmText : text;
    b.addEventListener("click", () => {
      if (S[stateKey] === id) { S[stateKey] = null; onConfirm(); renderMembers(); return; }
      S[stateKey] = id;
      renderMembers();
      setTimeout(() => { if (S[stateKey] === id) { S[stateKey] = null; renderMembers(); } }, 3000);
    });
    return b;
  }

  function renderMembers() {
    renderTeamName();
    renderTeamTools();
    const active = activeMembers();
    const inactive = [...S.members.entries()]
      .filter(([, m]) => m.active === false)
      .sort((a, b) => a[1].name.localeCompare(b[1].name, "ko"));
    $("memberCount").textContent = L(`${active.length}명`, `${active.length}`);
    renderBulk(active);

    const list = $("memberList");
    // 목록은 따로 스크롤되는 상자라, 다시 그려도 보던 위치를 유지한다 (아래쪽 회원의 부상·삭제를 눌러도 위로 튀지 않게)
    const listTop = list.scrollTop;
    list.replaceChildren();
    if (!active.length) {
      const li = document.createElement("li");
      li.className = "empty-row";
      li.textContent = S.mode === "loading" ? L("불러오는 중", "Loading") : L("등록된 회원이 없습니다", "No members yet");
      list.append(li);
    }
    for (const [id, m] of active) {
      const li = document.createElement("li");

      // 선택 모드: 줄 전체가 하나의 선택 버튼
      if (S.bulk) {
        const on = S.bulkSel.has(id);
        li.className = "bulk-li";
        const b = document.createElement("button");
        b.type = "button";
        b.className = "bulk-row" + (on ? " on" : "");
        b.setAttribute("aria-pressed", on);
        const box = document.createElement("i");
        box.className = "bulk-check";
        box.setAttribute("aria-hidden", "true");
        const name = document.createElement("span");
        name.textContent = m.name;
        b.append(box, name);
        b.addEventListener("click", () => toggleBulkPick(id));
        li.append(b);
        list.append(li);
        continue;
      }

      if (S.editId === id) {
        li.className = "editing";
        const input = document.createElement("input");
        input.type = "text";
        input.id = "editName-" + id;
        input.maxLength = 40;
        const hadFocus = document.activeElement?.id === input.id;
        const caret = hadFocus ? document.activeElement.selectionStart : null;
        input.value = S.editDraft ?? m.name;
        input.className = "edit-input";
        input.setAttribute("aria-label", L(`${m.name} 새 이름`, `New name for ${m.name}`));
        input.addEventListener("input", () => { S.editDraft = input.value; });
        const sel = document.createElement("select");
        sel.className = "team-sel";
        sel.id = "editTeam-" + id;
        sel.setAttribute("aria-label", L(`${m.name} 소속 팀`, `${m.name}'s team`));
        activeTeams().forEach(([t]) => sel.add(new Option(`${tn(t)}`, t)));
        sel.value = S.editTeam ?? m.team;
        sel.addEventListener("change", () => { S.editTeam = sel.value; });
        const save = document.createElement("button");
        save.className = "row-btn";
        save.textContent = L("저장", "Save");
        const cancel = document.createElement("button");
        cancel.className = "row-btn";
        cancel.textContent = L("취소", "Cancel");
        const doSave = () => saveMember(id, input.value, sel.value);
        const doCancel = () => { S.editId = null; S.editDraft = null; S.editTeam = null; renderMembers(); };
        save.addEventListener("click", doSave);
        cancel.addEventListener("click", doCancel);
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter") { e.preventDefault(); doSave(); }
          if (e.key === "Escape") doCancel();
        });
        const btns = document.createElement("div");
        btns.className = "row-actions";
        btns.append(sel, save, cancel);
        li.append(input, btns);
        list.append(li);
        setTimeout(() => {
          input.focus();
          if (caret !== null) input.setSelectionRange(caret, caret);
          else if (S.editDraft === null) input.select();
        }, 0);
        continue;
      }

      const name = document.createElement("span");
      name.textContent = m.name;
      // 이름 뒤에 작게: 회원으로 등록한 날짜 (예전 백업처럼 날짜가 없으면 생략)
      const md = m.created_at ? new Date(m.created_at) : null;
      if (md && !isNaN(md)) {
        const reg = document.createElement("small");
        reg.className = "reg num";
        const dd = `${String(md.getFullYear()).slice(2)}.${md.getMonth() + 1}.${md.getDate()}`;
        reg.textContent = L(`${dd} 등록`, `Added ${dd}`);
        reg.title = L(`${ymd(md)} 등록`, `Added ${ymd(md)}`);
        name.append(reg);
      }
      const edit = document.createElement("button");
      edit.className = "row-btn";
      edit.textContent = L("수정", "Edit");
      edit.setAttribute("aria-label", L(`${m.name} 이름 수정`, `Edit ${m.name}`));
      edit.addEventListener("click", () => {
        S.editId = id; S.editDraft = null; S.editTeam = null; S.confirmDel = null;
        renderMembers();
      });
      const del = confirmButton(L("삭제", "Remove"), L("정말 삭제할까요?", "Really remove?"), "confirmDel", id, () => removeMember(id));
      del.setAttribute("aria-label", L(`${m.name} 삭제`, `Remove ${m.name}`));
      // 부상: 누르면 빨갛게 켜지고, 출석판에서 이름이 흐려진다
      const hurt = isInjured(id);
      const inj = document.createElement("button");
      inj.className = "row-btn injury" + (hurt ? " on" : "");
      inj.textContent = L("부상", "Injured");
      inj.setAttribute("aria-pressed", hurt);
      inj.setAttribute("aria-label", L(`${m.name} 부상 ${hurt ? "해제" : "표시"}`, `${hurt ? "Unmark" : "Mark"} ${m.name} as injured`));
      inj.addEventListener("click", () => toggleInjured(id));
      const btns = document.createElement("div");
      btns.className = "row-actions";
      btns.append(inj, edit, del);
      li.append(name, btns);
      list.append(li);
    }

    list.scrollTop = listTop;
    $("inactiveBox").hidden = !inactive.length;
    $("inactiveCount").textContent = L(`${inactive.length}명`, `${inactive.length}`);
    const il = $("inactiveList");
    il.replaceChildren();
    for (const [id, m] of inactive) {
      const li = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = m.name;
      const btn = document.createElement("button");
      btn.className = "row-btn";
      btn.textContent = L("복구", "Restore");
      btn.addEventListener("click", () => restoreMember(id));
      const purge = confirmButton(L("완전 삭제", "Delete forever"), L("기록까지 지울까요?", "Erase records too?"), "confirmPurge", id, () => purgeMember(id));
      purge.setAttribute("aria-label", L(`${m.name} 완전 삭제`, `Permanently delete ${m.name}`));
      const btns = document.createElement("div");
      btns.className = "row-actions";
      btns.append(btn, purge);
      li.append(name, btns);
      il.append(li);
    }
  }

  // 다시 그려도 보던 위치를 유지한다 (누른 버튼이 다시 그려지며 사라질 때 휴대폰에서 화면이 위로 튀는 것 방지)
  let shownToday = null; // 마지막으로 그렸을 때의 오늘 날짜
  function renderAll() {
    shownToday = ymd(new Date());
    const y = window.scrollY;
    const active = document.activeElement;
    const hadFocusInList = active && active !== document.body && (active.closest?.("#attBody, #rankBody, #memberList, #inactiveList, #field, #picker, #gameTabs"));
    renderTeams();
    renderHeader();
    renderLineup();
    renderGrid();
    renderSide();
    renderMembers();
    renderStats();
    renderBackup();
    renderEditLock();
    if (hadFocusInList && document.activeElement !== active) active.blur?.();
    if (Math.abs(window.scrollY - y) > 1) window.scrollTo(0, y);
  }

  // ---------- 이벤트 ----------
  // ---------- 달력: 지금 팀의 모임이 있던 날을 동그라미로 표시 ----------
  let calView = null; // 보고 있는 달의 1일 (Date)
  let calMove = false; // true면 "날짜 수정": 누른 날짜로 지금 날짜의 기록을 옮긴다
  function openCalendar(move) {
    calMove = move === true;
    const d = parseYmd(S.date);
    calView = new Date(d.getFullYear(), d.getMonth(), 1);
    $("calMoveHint").hidden = !calMove;
    $("calMoveHint").textContent = L(`${label(S.date)} ${tn(S.team)} 기록을 옮길 날짜를 고르세요`,
      `Choose the date to move ${tn(S.team)}'s records for ${label(S.date)} to`);
    $("calToday").hidden = calMove;
    renderCalendar();
    $("calModal").hidden = false;
    document.body.classList.add("modal-open");
    ($("calGrid").querySelector(".sel") || $("calClose")).focus();
  }
  function closeCalendar() {
    const wasMove = calMove;
    calMove = false;
    $("calModal").hidden = true;
    document.body.classList.remove("modal-open");
    $(wasMove ? "moveDayBtn" : "calBtn").focus({ preventScroll: true });
  }
  // 날짜 수정: 지금 날짜의 이 팀 기록(출석·포지션)을 고른 날짜로 옮긴다
  async function moveDayTo(to) {
    const from = S.date, team = S.team;
    if (to === from) { closeCalendar(); return; }
    if (hasAny(to) || teamHasLineup(to)) {
      toast(L(`${label(to, true)}에는 이미 ${tn(team)} 기록이 있어 옮길 수 없습니다. 그 날짜 기록을 먼저 지워 주세요.`,
        `${tn(team)} already has records on ${label(to, true)}. Delete them first to move here.`));
      return;
    }
    closeCalendar();
    const ok = await askConfirm(L("날짜 수정", "Change date"),
      L(`${tn(team)}의 <b>${label(from, true)}</b> 출석·포지션 기록을 <b>${label(to, true)}</b>(으)로 옮길까요?`,
        `Move ${tn(team)}'s attendance and lineups from <b>${label(from, true)}</b> to <b>${label(to, true)}</b>?`),
      L("옮기기", "Move"));
    if (!ok) return;
    write(() => {
      dbMoveTeamDay(from, to, team);
      const shown = S.shownGames.get(`${from}|${team}`);
      S.shownGames.delete(`${from}|${team}`);
      if (shown) S.shownGames.set(`${to}|${team}`, shown);
      S.date = to;
      S.pickSlot = null;
      S.unlockDate = null;
    }, L(`${label(to, true)}(으)로 기록을 옮겼습니다.`, `Records moved to ${label(to, true)}.`));
  }
  function renderCalendar() {
    if (!calView) return;
    const y = calView.getFullYear(), m = calView.getMonth();
    $("calTitle").textContent = L(`${y}년 ${m + 1}월`, `${MON_EN[m]} ${y}`);
    const grid = $("calGrid");
    grid.replaceChildren();
    const lead = new Date(y, m, 1).getDay();
    const days = new Date(y, m + 1, 0).getDate();
    const today = ymd(new Date());
    for (let i = 0; i < lead; i++) grid.append(document.createElement("span"));
    for (let n = 1; n <= days; n++) {
      const ds = ymd(new Date(y, m, n));
      const met = hasAny(ds) || teamHasLineup(ds);
      const b = document.createElement("button");
      b.type = "button";
      b.className = "cal-day-btn" + (met ? " met" : "") + (ds === S.date ? " sel" : "") + (ds === today ? " today" : "");
      b.textContent = n;
      const dow = new Date(y, m, n).getDay();
      if (dow === 0) b.classList.add("sun");
      b.setAttribute("aria-label", L(`${m + 1}월 ${n}일 (${wd(dow)})${met ? ", 모임 있음" : ""}${ds === today ? ", 오늘" : ""}`,
        `${wd(dow)}, ${MON_EN[m]} ${n}${met ? ", meeting" : ""}${ds === today ? ", today" : ""}`));
      if (ds === S.date) b.setAttribute("aria-current", "date");
      b.addEventListener("click", () => {
        if (calMove) { moveDayTo(ds); return; }
        closeCalendar();
        setDate(ds);
      });
      grid.append(b);
    }
  }
  function shiftCalendar(n) {
    calView = new Date(calView.getFullYear(), calView.getMonth() + n, 1);
    renderCalendar();
  }

  // ---------- 하단 탭 (휴대폰 화면에서만 한 번에 한 화면) ----------
  const VIEW_KEY = "soccer-local-view";
  const SORT_KEY = "soccer-local-sort";
  const VIEWS = ["check", "lineup", "summary", "stats", "members"];
  function setView(v, keepScroll) {
    if (!VIEWS.includes(v)) v = "check";
    document.body.dataset.view = v;
    document.querySelectorAll(".view").forEach((el) => el.classList.toggle("active", el.dataset.view === v));
    document.querySelectorAll("#tabbar [data-tab]").forEach((b) => {
      if (b.dataset.tab === v) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    });
    if (v !== "lineup" && S.pickSlot !== null) { S.pickSlot = null; renderLineup(); }
    try { localStorage.setItem(VIEW_KEY, v); } catch (e) { /* 저장 불가 시 무시 */ }
    if (!keepScroll && window.matchMedia("(max-width: 860px)").matches) window.scrollTo(0, 0);
  }
  $("tabbar").addEventListener("click", (e) => {
    const b = e.target.closest("[data-tab]");
    if (b) setView(b.dataset.tab);
  });
  // 빈 출석판의 "회원 추가하기": 회원 탭으로 가서 이름 입력칸에 바로 커서
  $("emptyAdd").addEventListener("click", () => {
    setView("members");
    const input = $("addInput");
    input.scrollIntoView({ block: "center" });
    input.focus({ preventScroll: true });
  });

  // 날짜를 바꾸면 바로 다시 그린다
  function setDate(d) {
    S.date = d;
    S.pickSlot = null;
    S.unlockDate = null;
    renderAll();
  }
  $("prevDay").addEventListener("click", () => setDate(shiftDate(S.date, -1)));
  $("nextDay").addEventListener("click", () => setDate(shiftDate(S.date, 1)));
  $("datePick").addEventListener("change", (e) => { if (e.target.value) setDate(e.target.value); });
  $("calBtn").addEventListener("click", () => openCalendar());
  $("moveDayBtn").addEventListener("click", () => openCalendar(true));
  $("calPrev").addEventListener("click", () => shiftCalendar(-1));
  $("calNext").addEventListener("click", () => shiftCalendar(1));
  $("calClose").addEventListener("click", closeCalendar);
  $("calToday").addEventListener("click", () => { closeCalendar(); setDate(ymd(new Date())); });
  $("calModal").addEventListener("click", (e) => { if (e.target === $("calModal")) closeCalendar(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("calModal").hidden) closeCalendar(); });
  // 삭제한 팀 링크로 오면 지금 팀 주소로 되돌린다
  window.addEventListener("hashchange", () => { const t = teamFromHash(); if (!t) setTeam(S.team); else if (t !== S.team) setTeam(t); });

  // 휴대폰: 회원 고르기 시트를 맨 위에서 아래로 끌어내리면 닫고 구장을 다시 크게 보여 준다
  (() => {
    const sheet = $("picker");
    const CLOSE_AT = 70; // 이만큼(px) 내리면 닫힘
    let drag = null;
    const reset = () => { sheet.style.transform = ""; sheet.classList.remove("dragging"); };
    sheet.addEventListener("touchstart", (e) => {
      // 목록을 이미 아래로 스크롤해 둔 상태에서는 평소처럼 스크롤만 한다
      drag = sheet.classList.contains("sheet") && sheet.scrollTop <= 0 ? { y: e.touches[0].clientY, dy: 0 } : null;
    }, { passive: true });
    sheet.addEventListener("touchmove", (e) => {
      if (!drag) return;
      const dy = e.touches[0].clientY - drag.y;
      if (dy <= 0 || sheet.scrollTop > 0) { drag = null; reset(); return; } // 위로 밀면 목록 스크롤
      drag.dy = dy;
      sheet.classList.add("dragging");
      sheet.style.transform = `translateY(${Math.round(dy * 0.7)}px)`;
    }, { passive: true });
    const end = () => {
      if (!drag) return;
      const close = drag.dy > CLOSE_AT;
      drag = null;
      reset();
      if (close) { S.pickSlot = null; renderLineup(); }
    };
    sheet.addEventListener("touchend", end);
    sheet.addEventListener("touchcancel", end);
  })();

  // 상대팀 이름: 입력을 마칠 때(칸을 벗어나거나 Enter) 저장
  $("oppInput").addEventListener("change", (e) => setOpponent(e.target.value));
  $("oppInput").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); e.target.blur(); } });

  $("formationSel").addEventListener("change", (e) => {
    setFormation(e.target.value);
  });

  $("addForm").addEventListener("submit", (e) => {
    e.preventDefault();
    if (S.mode !== "live") { toast(L("기록을 불러온 뒤에 다시 시도해 주세요.", "Please try again after records load.")); return; }
    const names = [...new Set($("addInput").value.split(/[,\n、·]+/).map((s) => s.trim()).filter(Boolean))].slice(0, 60);
    if (!names.length) return;
    $("addInput").value = "";
    addMembers(names);
  });

  $("periodChips").addEventListener("click", (e) => {
    const b = e.target.closest("[data-period]");
    if (!b) return;
    S.period = b.dataset.period;
    document.querySelectorAll("#periodChips .chip").forEach((c) => c.setAttribute("aria-pressed", c === b));
    // "기간": 처음엔 최근 1개월로 채우고 날짜 칸을 보여 준다
    if (S.period === "range" && !S.rangeFrom) {
      const today = new Date();
      S.rangeTo = ymd(today);
      S.rangeFrom = shiftDate(ymd(monthBefore(today)), 1);
    }
    renderRange();
    renderStats();
  });

  // 기간 직접 고르기: 시작 ≤ 끝, 길이는 최대 1년 (넘으면 반대쪽 날짜를 맞춘다)
  function yearAfter(s) { const d = parseYmd(s); return ymd(new Date(d.getFullYear() + 1, d.getMonth(), d.getDate() - 1)); }
  function yearBefore(s) { const d = parseYmd(s); return ymd(new Date(d.getFullYear() - 1, d.getMonth(), d.getDate() + 1)); }
  function renderRange() {
    const on = S.period === "range";
    $("rangeRow").hidden = !on;
    if (!on) return;
    $("rangeFrom").value = S.rangeFrom;
    $("rangeTo").value = S.rangeTo;
    $("rangeFrom").max = S.rangeTo;
    $("rangeTo").min = S.rangeFrom;
    $("rangeTo").max = yearAfter(S.rangeFrom);
  }
  function setRange(which, v) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) { renderRange(); return; }
    let adjusted = false;
    if (which === "from") {
      S.rangeFrom = v;
      if (S.rangeTo < v) S.rangeTo = v;
      if (S.rangeTo > yearAfter(v)) { S.rangeTo = yearAfter(v); adjusted = true; }
    } else {
      S.rangeTo = v;
      if (S.rangeFrom > v) S.rangeFrom = v;
      if (S.rangeFrom < yearBefore(v)) { S.rangeFrom = yearBefore(v); adjusted = true; }
    }
    if (adjusted) toast(L("기간은 최대 1년까지 고를 수 있어 날짜를 맞췄습니다.", "The range can be up to 1 year, so the other date was adjusted."));
    renderRange();
    renderStats();
  }
  $("rangeFrom").addEventListener("change", (e) => setRange("from", e.target.value));
  $("rangeTo").addEventListener("change", (e) => setRange("to", e.target.value));

  $("saveLineupBtn").addEventListener("click", saveLineupImage);
  $("saveAttBtn").addEventListener("click", saveAttendanceImage);
  $("deleteDayBtn").addEventListener("click", deleteDay);
  $("imgCloseBtn").addEventListener("click", closeImageModal);
  $("imgDownloadBtn").addEventListener("click", downloadShot);
  $("imgShareBtn").addEventListener("click", shareShot);
  $("imgFilterSeg").addEventListener("click", (e) => { const b = e.target.closest("[data-imgfilter]"); if (b) setAttImgFilter(b.dataset.imgfilter); });
  $("imgModal").addEventListener("click", (e) => { if (e.target === $("imgModal")) closeImageModal(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("imgModal").hidden) closeImageModal(); });

  $("exportBtn").addEventListener("click", exportAttendance);

  $("rankSort").addEventListener("click", (e) => {
    const b = e.target.closest("[data-sort]");
    if (b) setRankSort(b.dataset.sort);
  });
  // 제목이나 펼치기 버튼을 누르면 그 칸을 접고 펼친다
  document.querySelectorAll(".foldable").forEach((sec) => {
    sec.querySelector(".fold-btn").addEventListener("click", () => toggleFold(sec));
    sec.querySelector(".panel-head h2").addEventListener("click", () => toggleFold(sec));
  });
  $("gsSort").addEventListener("click", (e) => {
    const b = e.target.closest("[data-sort]");
    if (b) setGsSort(b.dataset.sort);
  });

  $("copyBtn").addEventListener("click", () => {
    const text = rosterText();
    const fb = $("copyFallback");
    const fallback = () => { fb.value = text; fb.hidden = false; fb.focus(); fb.select(); toast(L("자동 복사가 막혀 있어요. 아래 글을 직접 복사해 주세요.", "Automatic copy is blocked. Copy the text below yourself.")); };
    try {
      navigator.clipboard.writeText(text).then(() => { fb.hidden = true; toast(L("명단을 복사했습니다. 단톡방에 붙여넣으세요.", "Roster copied. Paste it into your group chat.")); }, fallback);
    } catch (e) { fallback(); }
  });

  $("backupBtn").addEventListener("click", openBackup);
  // 백업 알림줄: 지금 백업 = 바로 백업 창, 나중에 = 오늘은 다시 안 띄움
  $("backupBarBtn").addEventListener("click", openBackup);
  $("backupBarLater").addEventListener("click", () => {
    try { localStorage.setItem(SNOOZE_KEY, ymd(new Date())); } catch (e) { /* 무시 */ }
    $("backupBar").hidden = true;
  });
  $("remindSeg").addEventListener("click", (e) => { const b = e.target.closest("[data-remind]"); if (b) setRemindDays(b.dataset.remind); });
  $("backupCloseBtn").addEventListener("click", closeBackup);
  $("backupDownloadBtn").addEventListener("click", downloadBackup);
  $("backupShareBtn").addEventListener("click", shareBackup);
  $("backupModal").addEventListener("click", (e) => { if (e.target === $("backupModal")) closeBackup(); });
  $("importBtn").addEventListener("click", () => { $("importFile").value = ""; $("importFile").click(); });
  $("importFile").addEventListener("change", (e) => { const f = e.target.files?.[0]; if (f) importBackupFile(f); });
  $("pasteBtn").addEventListener("click", openPaste);
  $("memoCancel").addEventListener("click", closeMemo);
  $("memoOk").addEventListener("click", saveMemo);
  // 넘치는 글자는 바로 자른다 (한글 조합 중에는 건드리지 않는다)
  const trimMemoInput = (e) => {
    if (e.isComposing) return;
    const el = $("memoInput"), cut = memoCut(el.value);
    if (cut !== el.value) el.value = cut;
  };
  $("memoInput").addEventListener("input", trimMemoInput);
  $("memoInput").addEventListener("compositionend", () => setTimeout(() => trimMemoInput({}), 0));
  $("memoInput").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); saveMemo(); } });
  $("memoModal").addEventListener("pointerdown", (e) => { if (e.target === $("memoModal")) closeMemo(); });
  $("pasteClose").addEventListener("click", closePaste);
  $("pasteCancel").addEventListener("click", closePaste);
  $("pasteOk").addEventListener("click", applyPaste);
  $("pasteInput").addEventListener("input", renderPasteResult);
  $("pasteModal").addEventListener("click", (e) => { if (e.target === $("pasteModal")) closePaste(); });
  $("askOk").addEventListener("click", () => closeAsk(true));
  $("askCancel").addEventListener("click", () => closeAsk(false));
  $("askModal").addEventListener("click", (e) => { if (e.target === $("askModal")) closeAsk(false); });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!$("askModal").hidden) closeAsk(false);
    else if (!$("backupModal").hidden) closeBackup();
    else if (!$("pasteModal").hidden) closePaste();
    else if (!$("memoModal").hidden) closeMemo();
  });

  // ---------- 설정: 언어 · 화면 모드 ----------
  // index.html의 고정 문구: data-en(내용), data-en-aria-label·placeholder·title·alt(속성)에 영어를 두고,
  // 처음 바꿀 때 원래 한국어를 data-ko(-속성)에 보관해 두었다가 되돌린다
  function applyStaticLang() {
    document.documentElement.lang = lang;
    document.querySelectorAll("[data-en]").forEach((el) => {
      if (el.dataset.ko === undefined) el.dataset.ko = el.innerHTML;
      el.innerHTML = lang === "ko" ? el.dataset.ko : el.dataset.en;
    });
    for (const a of ["aria-label", "placeholder", "title", "alt", "href"]) {
      document.querySelectorAll(`[data-en-${a}]`).forEach((el) => {
        if (!el.hasAttribute(`data-ko-${a}`)) el.setAttribute(`data-ko-${a}`, el.getAttribute(a) || "");
        el.setAttribute(a, el.getAttribute(`data-${lang === "ko" ? "ko" : "en"}-${a}`));
      });
    }
  }

  // 화면 모드: 시스템(고른 적 없음 포함)이면 휴대폰 설정(라이트/다크)을 따른다
  function themeMode() {
    const t = document.documentElement.dataset.theme;
    return t === "light" || t === "dark" ? t : "system";
  }
  function effectiveTheme() {
    const t = document.documentElement.dataset.theme;
    if (t === "light" || t === "dark") return t;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function renderSettings() {
    document.querySelectorAll("#langSeg [data-lang]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.lang === lang));
    const th = themeMode();
    document.querySelectorAll("#themeSeg [data-theme-set]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.themeSet === th));
    const pc = posColorMode();
    document.querySelectorAll("#posColorSeg [data-poscolor]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.poscolor === pc));
    document.querySelectorAll("#absentSeg [data-absent]").forEach((b) => b.setAttribute("aria-pressed", Number(b.dataset.absent) === S.absentN));
    document.querySelectorAll("#recentSeg [data-recent]").forEach((b) => b.setAttribute("aria-pressed", Number(b.dataset.recent) === S.recentShown));
    $("absentHint").textContent = L(`포지션에서 회원을 고를 때, 최근 ${S.absentN}번 모임에 한 번도 안 나온 회원을 아래쪽에 따로 모읍니다.`,
      `When picking members for a position, those who missed all of the last ${S.absentN} meeting${S.absentN === 1 ? "" : "s"} are grouped at the bottom.`);
    renderSetInfo();
  }

  // 최근 모임 불참 기준 (1~5번, 기본 3번)
  const ABSENT_KEY = "soccer-local-absent";
  function setAbsentN(v) {
    const n = Math.min(5, Math.max(1, Math.round(Number(v)) || 3));
    S.absentN = n;
    try { localStorage.setItem(ABSENT_KEY, String(n)); } catch (e) { /* 저장 불가 시 이번만 적용 */ }
    renderSettings();
    renderLineup();
  }

  // 상단 최근 모임 날짜 수 (1~7)
  const RECENT_KEY = "soccer-local-recent";
  function setRecentShown(v) {
    S.recentShown = Math.min(7, Math.max(1, Math.round(Number(v)) || 5));
    try { localStorage.setItem(RECENT_KEY, String(S.recentShown)); } catch (e) { /* 저장 불가 시 이번만 적용 */ }
    renderSettings();
    renderHeader();
  }

  // 사용 설명서 창
  function openHelp() {
    $("helpModal").hidden = false;
    document.body.classList.add("modal-open");
    $("helpClose").focus();
  }
  function closeHelp() {
    $("helpModal").hidden = true;
    // 설정 창 위에서 열었으므로 설정 창이 열려 있으면 화면 고정은 그대로 둔다
    if ($("setModal").hidden) document.body.classList.remove("modal-open");
    $("helpBtn").focus({ preventScroll: true });
  }

  // 포지션별 전술 창 (설명서처럼 설정 창 위에 뜬다)
  function openTac() {
    $("tacModal").hidden = false;
    document.body.classList.add("modal-open");
    $("tacClose").focus();
  }
  function closeTac() {
    $("tacModal").hidden = true;
    if ($("setModal").hidden) document.body.classList.remove("modal-open");
    $("tacBtn").focus({ preventScroll: true });
  }

  // 포메이션 설명: [한 줄 성격, 장점, 약점, 이럴 때 쓰기] (한국어, 영어)
  const FORM_INFO = {
    "4-4-2": {
      ko: ["균형형: 수비 4 · 미드 4 · 공격 2",
        "두 줄 수비가 단단하고 자리가 단순해 처음 맞춰 보는 팀도 쉽게 씁니다. 투톱이 함께 압박하고 서로 패스를 주고받습니다.",
        "중앙 미드가 2명뿐이라 미드필더가 많은 상대에게 중원을 내줄 수 있습니다.",
        "인원이 고르게 나왔을 때, 기본으로 시작하기 좋습니다. 측면 미드가 수비 때 꼭 내려와야 합니다."],
      en: ["Balanced: 4 defenders · 4 midfielders · 2 forwards",
        "Two solid banks of four and simple roles, so even a new group can use it. The two forwards press and combine together.",
        "Only two central midfielders, so a midfield-heavy opponent can take over the middle.",
        "A good default when the squad is even. Wide midfielders must track back on defense."],
    },
    "4-3-3": {
      ko: ["공격형: 수비 4 · 미드 3 · 공격 3",
        "윙어 둘이 측면을 넓게 벌려 공간을 만들고, 앞에서부터 세 명이 압박합니다. 중앙 미드 3명이 공을 오래 지킵니다.",
        "윙어가 내려오지 않으면 풀백이 측면에서 2대1을 당하기 쉽습니다.",
        "빠르고 1대1에 강한 측면 공격수가 있을 때, 골이 필요할 때 씁니다."],
      en: ["Attacking: 4 defenders · 3 midfielders · 3 forwards",
        "Two wingers stretch the pitch and three forwards press high. Three central midfielders keep the ball well.",
        "If the wingers don't track back, the full backs get outnumbered on the flanks.",
        "Use it with quick wide players who beat defenders 1-on-1, or when you need goals."],
    },
    "4-2-3-1": {
      ko: ["안정형: 수비 4 · 수비형 미드 2 · 공격형 미드 3 · 공격 1",
        "수비형 미드 2명이 수비 앞을 지켜 역습에 강합니다. CAM이 공격을 풀고 양쪽 윙이 지원합니다.",
        "원톱이 고립되기 쉬워, 2선이 함께 올라가지 않으면 골이 잘 안 납니다.",
        "강한 상대를 만나 실점을 줄이고 싶을 때, 패스 좋은 중앙 선수가 있을 때 씁니다."],
      en: ["Steady: 4 defenders · 2 holding mids · 3 attacking mids · 1 striker",
        "Two holding midfielders shield the back line, so it handles counters well. The CAM unlocks attacks with help from the wingers.",
        "The lone striker can get isolated; without the second line joining in, goals dry up.",
        "Use it against stronger teams to concede less, or when you have a good passer in the middle."],
    },
    "3-5-2": {
      ko: ["중원 장악형: 수비 3 · 미드 5 · 공격 2",
        "미드필더가 5명이라 중원 싸움에서 유리합니다. 윙백이 측면 전체를 오르내리며 공격 숫자를 늘립니다.",
        "센터백이 3명이라 측면 뒤 공간이 비기 쉽고, 윙백의 체력 부담이 큽니다.",
        "체력 좋은 측면 선수가 있을 때, 상대가 투톱일 때 씁니다. 공을 잃으면 윙백이 먼저 내려옵니다."],
      en: ["Midfield control: 3 defenders · 5 midfielders · 2 forwards",
        "Five midfielders win the battle in the middle, and wing backs run the whole flank to add attackers.",
        "With three center backs, space behind the flanks opens up and the wing backs have to run a lot.",
        "Use it with fit wide players or against two strikers. When the ball is lost, wing backs drop first."],
    },
  };

  // 작은 구장 그림: 포지션 화면과 같은 자리·같은 색 점
  function formationMini(f) {
    const pitch = document.createElement("div");
    pitch.className = "fm-pitch";
    pitch.setAttribute("aria-hidden", "true");
    for (const [pos, x, y] of FORMATIONS[f]) {
      const d = document.createElement("span");
      d.className = `fm-dot role-${posRole(pos)}`;
      d.style.left = x + "%";
      d.style.top = y + "%";
      d.textContent = pos;
      pitch.append(d);
    }
    return pitch;
  }

  function renderFormations() {
    const body = $("formBody");
    body.replaceChildren();
    const heads = L(["장점", "약점", "이럴 때"], ["Strengths", "Weaknesses", "When to use"]);
    for (const f of Object.keys(FORMATIONS)) {
      const [kind, ...rest] = FORM_INFO[f][lang === "ko" ? "ko" : "en"];
      const sec = document.createElement("section");
      sec.className = "fm-item";
      const text = document.createElement("div");
      text.className = "fm-text";
      const h = document.createElement("h3");
      h.textContent = f;
      const k = document.createElement("p");
      k.className = "tac-role";
      k.textContent = kind;
      const dl = document.createElement("dl");
      rest.forEach((t, n) => {
        const dt = document.createElement("dt");
        dt.textContent = heads[n];
        const dd = document.createElement("dd");
        dd.textContent = t;
        dl.append(dt, dd);
      });
      text.append(h, k, dl);
      sec.append(formationMini(f), text);
      body.append(sec);
    }
  }
  function openForm() {
    renderFormations();
    $("formModal").hidden = false;
    $("formBody").scrollTop = 0;
    document.body.classList.add("modal-open");
    $("formClose").focus();
  }
  // ---------- 축구 상식 퀴즈: 문제(quiz.js)에서 10개를 골라 하나씩 풀고, 고르면 바로 정답과 해설 ----------
  const QUIZ_ROUND = 10;
  let quiz = null; // {list: [문제…], i, score, picked: 고른 보기 번호 또는 null}
  function shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  function startQuiz() {
    // 화면 언어에 맞는 문제 (영어 문제가 없으면 한국어)
    const set = lang === "ko" ? window.QUIZ_KO : window.QUIZ_EN || window.QUIZ_KO;
    const all = Array.isArray(set) ? set : [];
    // 보기 순서도 섞어서 같은 문제라도 정답 위치가 바뀌게 한다
    const list = shuffle(all).slice(0, QUIZ_ROUND).map((x) => {
      const order = shuffle(x.c.map((_, k) => k));
      return { q: x.q, c: order.map((k) => x.c[k]), a: order.indexOf(x.a), e: x.e };
    });
    quiz = { list, i: 0, score: 0, picked: null };
    renderQuiz();
  }
  function renderQuiz() {
    const body = $("quizBody");
    body.replaceChildren();
    if (!quiz || !quiz.list.length) {
      const p = document.createElement("p");
      p.textContent = L("퀴즈 문제를 불러오지 못했습니다.", "Couldn't load the quiz.");
      body.append(p);
      return;
    }
    const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
    // 다 풀었으면 점수와 다시 하기
    if (quiz.i >= quiz.list.length) {
      const n = quiz.list.length;
      const box = el("div", "quiz-end");
      box.append(el("b", "quiz-score num", `${quiz.score} / ${n}`),
        el("p", null, quiz.score === n ? L("만점! 규칙 박사네요.", "Perfect score!")
          : quiz.score >= n * 0.7 ? L("잘했어요! 규칙을 잘 알고 있어요.", "Well done!")
          : L("조금 더 알아볼까요? 다시 풀면 다른 문제가 나옵니다.", "Try again for a new set of questions.")));
      const again = el("button", "btn", L("다시 하기", "Play again"));
      again.type = "button";
      again.addEventListener("click", startQuiz);
      box.append(again);
      body.append(box);
      again.focus();
      return;
    }
    const x = quiz.list[quiz.i];
    const head = el("div", "quiz-head");
    head.append(el("span", "quiz-no num", `${quiz.i + 1} / ${quiz.list.length}`), el("span", "quiz-pts num", L(`맞힌 문제 ${quiz.score}`, `Score ${quiz.score}`)));
    const bar = el("div", "quiz-bar");
    const fill = el("i");
    fill.style.width = `${(quiz.i / quiz.list.length) * 100}%`;
    bar.append(fill);
    const q = el("p", "quiz-q", x.q);
    const opts = el("div", "quiz-opts");
    x.c.forEach((t, k) => {
      const b = el("button", "quiz-opt");
      b.type = "button";
      b.append(el("span", "quiz-key", "①②③④"[k]), el("span", null, t));
      if (quiz.picked !== null) {
        b.disabled = true;
        if (k === x.a) b.classList.add("right");
        else if (k === quiz.picked) b.classList.add("wrong");
      }
      b.addEventListener("click", () => {
        if (quiz.picked !== null) return;
        quiz.picked = k;
        if (k === x.a) quiz.score++;
        renderQuiz();
      });
      opts.append(b);
    });
    body.append(head, bar, q, opts);
    if (quiz.picked !== null) {
      const ok = quiz.picked === x.a;
      const ex = el("div", "quiz-ex " + (ok ? "ok" : "no"));
      ex.append(el("b", null, ok ? L("정답!", "Correct!") : L("아쉬워요", "Not quite")), el("p", null, x.e));
      const next = el("button", "btn", quiz.i + 1 < quiz.list.length ? L("다음 문제", "Next") : L("결과 보기", "See result"));
      next.type = "button";
      next.addEventListener("click", () => { quiz.i++; quiz.picked = null; renderQuiz(); body.scrollTop = 0; });
      body.append(ex, next);
      next.focus({ preventScroll: true });
      ex.scrollIntoView({ block: "nearest" });
    }
  }
  function openQuiz() {
    startQuiz();
    $("quizModal").hidden = false;
    document.body.classList.add("modal-open");
    $("quizClose").focus();
  }
  // 오픈소스 라이선스 창 (설명서처럼 설정 창 위에 뜬다)
  function openOss() {
    $("ossModal").hidden = false;
    document.body.classList.add("modal-open");
    $("ossClose").focus();
  }
  function closeOss() {
    $("ossModal").hidden = true;
    if ($("setModal").hidden) document.body.classList.remove("modal-open");
    $("ossBtn").focus({ preventScroll: true });
  }
  function closeQuiz() {
    $("quizModal").hidden = true;
    if ($("setModal").hidden) document.body.classList.remove("modal-open");
    $("quizBtn").focus({ preventScroll: true });
  }

  function closeForm() {
    $("formModal").hidden = true;
    if ($("setModal").hidden) document.body.classList.remove("modal-open");
    $("formBtn").focus({ preventScroll: true });
  }

  // 포지션 색상: 컬러(기본) = 공격·미드·수비·골키퍼를 색으로 구분, 단색 = 예전처럼 한 가지 색
  const POSCOLOR_KEY = "soccer-local-poscolor";
  function posColorMode() { return document.documentElement.dataset.poscolor === "mono" ? "mono" : "color"; }
  function setPosColor(v) {
    const m = v === "mono" ? "mono" : "color";
    document.documentElement.dataset.poscolor = m;
    try { localStorage.setItem(POSCOLOR_KEY, m); } catch (e) { /* 저장 불가 시 이번만 적용 */ }
    renderSettings();
  }

  // 앱 버전만 보여 준다 (폰에 업데이트가 들어왔는지 확인용)
  const APP_VERSION = 120; // sw.js의 VERSION과 같게 올린다
  function renderSetInfo() {
    $("setInfo").textContent = L(`버전 ${APP_VERSION}`, `Version ${APP_VERSION}`);
  }

  function setLang(v) {
    lang = v === "ko" ? "ko" : "en";
    try { localStorage.setItem(LANG_KEY, lang); } catch (e) { /* 저장 불가 시 이번만 적용 */ }
    applyStaticLang();
    if (noticeMsg) showNotice(noticeMsg);
    renderAll();
    if (!$("calModal").hidden) renderCalendar();
    renderSettings();
  }

  function setTheme(v) {
    if (v === "system") {
      // 시스템: 고른 모드를 지워 휴대폰 설정을 따른다 (boot.js의 첫 화면 규칙과 같음)
      delete document.documentElement.dataset.theme;
      $("colorSchemeMeta").content = "light dark";
      try { localStorage.removeItem(THEME_KEY); } catch (e) { /* 저장 불가 시 이번만 적용 */ }
      renderSettings();
      return;
    }
    const t = v === "dark" ? "dark" : "light";
    document.documentElement.dataset.theme = t;
    // 라이트는 "라이트 전용"으로 알려 브라우저의 강제 다크 변환을 막는다 (index.html 머리말과 같은 규칙)
    $("colorSchemeMeta").content = t === "light" ? "only light" : "dark";
    try { localStorage.setItem(THEME_KEY, t); } catch (e) { /* 저장 불가 시 이번만 적용 */ }
    renderSettings();
  }

  // 설정 창은 PC는 상단 버튼, 휴대폰은 하단 탭에서 연다. 닫으면 연 버튼으로 돌아간다
  let setOpener = null;
  function openSettings(e) {
    setOpener = e?.currentTarget || null;
    renderSettings();
    $("setModal").hidden = false;
    document.body.classList.add("modal-open");
    $("setClose").focus();
  }
  function closeSettings() {
    $("setModal").hidden = true;
    document.body.classList.remove("modal-open");
    setOpener?.focus({ preventScroll: true });
  }
  $("setBtn").addEventListener("click", openSettings);
  $("teamAddBtn").addEventListener("click", startAddTeam);
  $("setTabBtn").addEventListener("click", openSettings);
  $("setClose").addEventListener("click", closeSettings);
  $("setModal").addEventListener("click", (e) => { if (e.target === $("setModal")) closeSettings(); });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!$("helpModal").hidden) closeHelp(); // 설명서가 위에 떠 있으면 그것부터 닫는다
    else if (!$("tacModal").hidden) closeTac();
    else if (!$("formModal").hidden) closeForm();
    else if (!$("quizModal").hidden) closeQuiz();
    else if (!$("ossModal").hidden) closeOss();
    else if (!$("setModal").hidden) closeSettings();
  });
  $("langSeg").addEventListener("click", (e) => { const b = e.target.closest("[data-lang]"); if (b) setLang(b.dataset.lang); });
  $("themeSeg").addEventListener("click", (e) => { const b = e.target.closest("[data-theme-set]"); if (b) setTheme(b.dataset.themeSet); });
  $("posColorSeg").addEventListener("click", (e) => { const b = e.target.closest("[data-poscolor]"); if (b) setPosColor(b.dataset.poscolor); });
  $("absentSeg").addEventListener("click", (e) => { const b = e.target.closest("[data-absent]"); if (b) setAbsentN(b.dataset.absent); });
  $("recentSeg").addEventListener("click", (e) => { const b = e.target.closest("[data-recent]"); if (b) setRecentShown(b.dataset.recent); });
  $("attModeSeg").addEventListener("click", (e) => { const b = e.target.closest("[data-attmode]"); if (b) setAttMode(b.dataset.attmode); });
  $("helpBtn").addEventListener("click", openHelp);
  $("helpClose").addEventListener("click", closeHelp);
  $("helpModal").addEventListener("click", (e) => { if (e.target === $("helpModal")) closeHelp(); });
  $("tacBtn").addEventListener("click", openTac);
  $("tacClose").addEventListener("click", closeTac);
  $("tacModal").addEventListener("click", (e) => { if (e.target === $("tacModal")) closeTac(); });
  $("formBtn").addEventListener("click", openForm);
  $("formClose").addEventListener("click", closeForm);
  $("formModal").addEventListener("click", (e) => { if (e.target === $("formModal")) closeForm(); });
  $("quizBtn").addEventListener("click", openQuiz);
  $("quizClose").addEventListener("click", closeQuiz);
  $("quizModal").addEventListener("click", (e) => { if (e.target === $("quizModal")) closeQuiz(); });
  $("ossBtn").addEventListener("click", openOss);
  // 별점 남기기: 안드로이드는 플레이 스토어 앱을 바로 열고(market://), 안 열리면 웹 페이지로.
  // 아이폰은 앱스토어에 없는 앱이므로 버튼을 숨긴다
  const PLAY_ID = "io.github.sedapa9277.bestlineup";
  const PLAY_WEB = `https://play.google.com/store/apps/details?id=${PLAY_ID}`;
  $("reviewBtn").hidden = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  $("reviewBtn").addEventListener("click", () => {
    if (!/Android/i.test(navigator.userAgent)) { window.open(PLAY_WEB, "_blank", "noopener"); return; }
    location.href = `market://details?id=${PLAY_ID}`;
    // 스토어 앱으로 넘어가면 이 화면이 가려진다. 1.5초 뒤에도 그대로면 웹 페이지를 연다
    setTimeout(() => { if (document.visibilityState === "visible") window.open(PLAY_WEB, "_blank", "noopener"); }, 1500);
  });
  $("ossClose").addEventListener("click", closeOss);
  $("ossModal").addEventListener("click", (e) => { if (e.target === $("ossModal")) closeOss(); });
  document.querySelectorAll("[data-edit-lock]").forEach((b) => b.addEventListener("click", toggleEditLock));
  $("bulkBtn").addEventListener("click", () => { if (S.bulk) exitBulk(); else enterBulk(); });
  // Esc: 열린 창이 없을 때만 선택 모드를 닫는다
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !S.bulk) return;
    if (document.querySelector(".help-modal:not([hidden]), [id$='Modal']:not([hidden])")) return;
    exitBulk();
  });

  // ---------- 휴대폰 뒤로가기: 앱이 바로 닫히지 않게 ----------
  // 기록에 "막이" 한 칸을 쌓아 두고, 뒤로가기가 오면 열린 창 → 회원 고르기 → 출석 화면 순서로 하나씩 되돌린다.
  // 출석 화면에서 아무것도 안 열려 있으면 안내만 하고, 2초 안에 한 번 더 누르면 그때 닫힌다.
  // 크롬은 사용자가 화면을 만지기 전에 쌓은 기록을 건너뛰므로, 막이는 터치·키 입력 때 다시 확인해 쌓는다
  let backExitTimer = null;
  function armBack() {
    if (backExitTimer || history.state?.backGuard) return;
    history.pushState({ backGuard: true }, "", location.href);
  }
  function backStep() {
    if (!$("askModal").hidden) { closeAsk(false); return true; }
    if (!$("helpModal").hidden) { closeHelp(); return true; }
    if (!$("tacModal").hidden) { closeTac(); return true; }
    if (!$("formModal").hidden) { closeForm(); return true; }
    if (!$("quizModal").hidden) { closeQuiz(); return true; }
    if (!$("ossModal").hidden) { closeOss(); return true; }
    if (!$("imgModal").hidden) { closeImageModal(); return true; }
    if (!$("backupModal").hidden) { closeBackup(); return true; }
    if (!$("pasteModal").hidden) { closePaste(); return true; }
    if (!$("memoModal").hidden) { closeMemo(); return true; }
    if (!$("setModal").hidden) { closeSettings(); return true; }
    if (!$("calModal").hidden) { closeCalendar(); return true; }
    if (S.pickSlot !== null) { S.pickSlot = null; renderLineup(); return true; }
    if (S.bulk && document.body.dataset.view === "members") { exitBulk(); return true; }
    if (document.body.dataset.view !== "check" && window.matchMedia("(max-width: 860px)").matches) { setView("check"); return true; }
    return false;
  }
  window.addEventListener("popstate", () => {
    if (backExitTimer) return; // 안내 뒤 한 번 더 누름: 그대로 둔다 (앱이 닫힘)
    if (backStep()) { armBack(); return; }
    toast(L("뒤로 버튼을 한 번 더 누르면 앱이 닫힙니다.", "Press back again to close the app."));
    backExitTimer = setTimeout(() => { backExitTimer = null; armBack(); }, 2000);
  });
  ["pointerdown", "keydown"].forEach((ev) => window.addEventListener(ev, armBack, { capture: true, passive: true }));

  // ---------- 시작 ----------
  applyStaticLang();
  // 예전(1~10)에 6 이상을 골랐으면 5로 맞춘다
  try { const n = Number(localStorage.getItem(ABSENT_KEY)); if (n >= 1) S.absentN = Math.min(5, Math.round(n)); } catch (e) { /* 기본 3번 */ }
  try { const n = Number(localStorage.getItem(RECENT_KEY)); if (n >= 1) S.recentShown = Math.min(7, Math.round(n)); } catch (e) { /* 기본 5개 */ }
  try { if (localStorage.getItem(ATTMODE_KEY) === "day") S.attMode = "day"; } catch (e) { /* 기본은 경기별 */ }
  try { S.pickOnlyIn = localStorage.getItem(PICK_ONLY_KEY) === "1"; } catch (e) { /* 기본은 모두 보기 */ }
  // 팀: 주소의 #faith/#hope/#love → 이 브라우저에서 마지막으로 고른 팀 → 믿음팀
  let savedTeam = null;
  try { savedTeam = localStorage.getItem(TEAM_KEY); } catch (e) { savedTeam = null; }
  const startTeam = teamFromHash() || (TEAMS.some(([t]) => t === savedTeam) ? savedTeam : "믿음"); // 저장된 팀 정보를 읽은 뒤 쉬는 팀이면 첫 팀으로 바뀐다
  S.team = startTeam;
  if (!teamFromHash()) history.replaceState(null, "", "#" + TEAMS.find(([t]) => t === startTeam)[1]);
  renderAll();
  let savedView = null;
  try { savedView = localStorage.getItem(VIEW_KEY); } catch (e) { savedView = null; }
  setView(savedView || "check", true);
  let savedSort = null;
  try { savedSort = localStorage.getItem(SORT_KEY); } catch (e) { savedSort = null; }
  setRankSort(savedSort || "rate");
  let savedGsSort = null;
  try { savedGsSort = localStorage.getItem(GS_SORT_KEY); } catch (e) { savedGsSort = null; }
  setGsSort(savedGsSort || "rate");

  load().then(() => {
    askPersist();
    // 앱을 열면 오늘 날짜로 시작하므로, 실행 화면이 사라진 뒤 경기 날짜를 고르라고 알려 준다
    if (S.mode === "live") setTimeout(() => {
      const d = parseYmd(S.date);
      toast(L(`경기 날짜를 선택해 주세요\n(지금 ${d.getMonth() + 1}월 ${d.getDate()}일)`, `Please choose the match date\n(now ${MON_EN[d.getMonth()]} ${d.getDate()})`), 4000);
    }, Math.max(300, 1200 - performance.now()));
  });
})();
