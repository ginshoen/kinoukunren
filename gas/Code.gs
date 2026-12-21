/**
 * 銀松苑 機能訓練記録アプリ — GAS サーバー
 * データベース: Google スプレッドシート
 *
 * 初回セットアップ: エディタで setup() を一度実行
 *   - コンテナバインド(スプレッドシートの拡張機能から作成)なら、そのシートに構築
 *   - スタンドアロンなら新規スプレッドシート「機能訓練記録DB」を作成して ID を保存
 */

var SHEETS = {
  staff: '職員マスタ',
  users: '利用者マスタ',
  exercises: '種目マスタ',
  checkins: 'チェックイン',
  vitals: 'バイタル',
  records: '訓練記録',
  cognitive: '脳トレ記録',
  cognitiveMenu: '脳トレメニュー',
  assessments: '評価記録',
  dailyStatus: '当日進捗',
  handoffs: '申し送り',
  templates: '定型文マスタ',
  goals: '個別目標進捗',
  voids: '取消記録',
  notebooks: '連絡帳',
};

var HEADERS = {
  staff: ['ID', '氏名', 'ふりがな', '職種', '権限', 'PINハッシュ', '有効', 'PINソルト', 'セッション世代'],
  // 13列目から右は 2026-11-10 原山さん「壱番館と同じ項目を弐番館にも」で足した列(USER_EXTRA_FIELDS と同じ順)。既存の列は動かさない
  users: ['ID', '氏名', '年齢', '介護度', '利用曜日', '予定種目', 'QRコード', 'ふりがな', '個人目標', '既往歴', '運動禁止事項', '顔写真',
    '性別', '生年月日', '利用区分', '備考', '曜日別の利用区分', 'アレルギー', '食事形態', '注意事項', '注意レベル', 'かかりつけ医',
    '緊急連絡先氏名', '緊急連絡先続柄', '緊急連絡先電話番号', '住所', '居宅介護支援事業所', '担当ケアマネ', '担当ケアマネ連絡先',
    '利用状況', '利用終了日'],
  // 有効=false の種目は記録画面のプルダウンに出さない(過去の記録の名前表示には使う)。2026-10-29 追加
  exercises: ['ID', '種目名', '短縮名', '選択肢ラベル', '選択肢', 'QRコード', '有効'],
  checkins: ['ID', '日付', '来苑時刻', '利用者ID', '帰苑時刻', '送迎区分', '記録者'],
  vitals: ['ID', '日付', '時刻', '利用者ID', '収縮期', '拡張期', '脈拍', '体温', 'SpO2', '体重', 'アラートフラグ', 'アラート内容', '体調・特記事項', '記録者'],
  records: ['ID', '日付', '時刻', '利用者ID', '種目ID', '実施量', '負荷', '所見', '記録者'],
  cognitive: ['ID', '日付', '時刻', '利用者ID', '実施内容', '結果・所見', '記録者', '所要時間(分)', '成果数値', '成果単位'],
  cognitiveMenu: ['ID', '内容', '有効'],
  assessments: ['ID', '日付', '利用者ID', '評価種別', '結果', '詳細', '記録者', '種目'],
  dailyStatus: ['ID', '日付', '利用者ID', '入浴済み', '食事済み', '連絡帳完了', '更新者', '更新時刻'],
  handoffs: ['ID', '作成日', '対象日', '利用者ID', '区分', '内容', '状態', '記録者', '完了日時', '完了者'],
  templates: ['ID', '種別', '内容', '有効'],
  goals: ['ID', '利用者ID', '目標', '開始日', '期限', '状態', '達成度', '最新評価', '更新日', '記録者'],
  voids: ['対象ID', '種別', '取消日時', '取消者'],
  // 職員が手分けして入力した連絡帳の本文・写真(利用者×日付で1行)。写真本体は重いので必ず最終列に置き、
  // 一覧の読み込みでは読まない(写真ありフラグで判定する)
  notebooks: ['ID', '日付', '利用者ID', '本文', '写真あり', '記録者', '更新時刻', '写真'],
};

// 旧版から名称だけ変更した列。順序が一致する場合に限り安全に移行する。
var HEADER_ALIASES = {
  checkins: { 2: ['時刻', '来苑時刻'] },
};

/**
 * HEADERS の右に、必要になったときだけ使う列(2026-11-17 現場要望「振替の方は受付で午前・午後を選ぶ」)。
 * HEADERS に入れず、見出しのセルも空けておく(連絡帳の写真の I・J列と同じ考え)。前の版へ戻したときに
 * 列の確認(ensureSchema_)で止まらないようにするため。見出しのセルには説明のメモだけを付ける。
 * 読むときは、シートにその列があれば一緒に読む。誰かが見出しに同じ名前を書いても止めない。
 */
var TRAILING_HEADERS = {
  checkins: ['午前午後'],
  // 2026-11-22 現場要望「実際の測定日を指定して保存」: 脳トレ・評価記録を当日以外の日付で入れたとき、いつ入力したかを残す列
  // 2026-11-25 現場要望「脳トレを手書きメモの形に」: 教材のレベルとプリントの番号(短い文字)。入力日時の右の L・M列
  cognitive: ['入力日時', 'レベル', '番号'],
  assessments: ['入力日時'],
};
/** TRAILING_HEADERS の列の見出しのセルに付ける説明のメモと、保存できないときの文に使う名前 */
var TRAILING_NOTES = {
  午前午後: { label: '午前・午後の部', note: '午前午後(受付で選んだ午前の部・午後の部。前の版へ戻せるよう見出しは空けています)' },
  入力日時: { label: '入力日時', note: '入力日時(実際に入力した日時。測定日・実施日と違う日に入力したかが分かる。前の版へ戻せるよう見出しは空けています)' },
  レベル: { label: '脳トレのレベル', note: 'レベル(脳トレの教材のレベル。2026-11-25〜。前の版へ戻せるよう見出しは空けています)' },
  番号: { label: '脳トレの番号', note: '番号(脳トレのプリントの番号。2026-11-25〜。前の版へ戻せるよう見出しは空けています)' },
};
var DAY_PARTS_ = ['午前', '午後'];
// 注意: 8列目(H列)を午前・午後に使っている。将来チェックインの HEADERS に列を足すときは、この列とぶつかるので
// 先に午前午後の値を新しい場所へ移す(2026-11-17 点検の指摘)
var CHECKIN_DAY_PART_COL = 8; // チェックインの H列(午前午後)

/** 読むときの列数。HEADERS ＋ シートにある分の TRAILING_HEADERS */
function readWidth_(sh, key) {
  var base = HEADERS[key].length;
  var extra = (TRAILING_HEADERS[key] || []).length;
  if (!extra) return base;
  return Math.max(base, Math.min(base + extra, sh.getMaxColumns()));
}

/** 使う列を用意する(なければ列を足す)。見出しのセルに別の言葉が入っていたら、ほかの用途とみて止める */
function ensureTrailingHeader_(sh, key) {
  var base = HEADERS[key].length;
  var extra = TRAILING_HEADERS[key] || [];
  ensureColumns_(sh, base + extra.length);
  var head = sh.getRange(1, base + 1, 1, extra.length).getDisplayValues()[0];
  for (var i = 0; i < extra.length; i++) {
    var actual = String(head[i] || '').trim();
    var info = TRAILING_NOTES[extra[i]] || { label: extra[i], note: extra[i] };
    if (actual && actual !== extra[i]) throw new Error('シート「' + SHEETS[key] + '」の' + (base + i + 1) + '列目が「' + actual + '」になっています。' + info.label + 'を保存できませんでした。');
    if (!actual) sh.getRange(1, base + i + 1).setNote(info.note);
  }
}

/** '午前' / '午後' 以外は ''(空=受付の時刻で分ける) */
function normalizeDayPart_(v) {
  var s = String(v == null ? '' : v).trim();
  return DAY_PARTS_.indexOf(s) >= 0 ? s : '';
}

// 1回のAPI実行中に同じスプレッドシート・シート行を何度も読み直さない。
var REQUEST_SS_ = null;
var REQUEST_ROWS_ = {};
var REQUEST_VOIDED_ = null;
var REQUEST_PROPS_ = null;
function resetRequestCache_() {
  REQUEST_SS_ = null;
  REQUEST_ROWS_ = {};
  REQUEST_VOIDED_ = null;
  REQUEST_PROPS_ = null;
}

/**
 * スクリプトプロパティの読み取り(1回のAPI実行で1回だけまとめて読む)。
 * 以前は合言葉・スキーマ版・署名鍵・シートIDを毎回1件ずつ読んでおり、そのたびに待ちが出ていた。
 */
function scriptProp_(key) {
  if (!REQUEST_PROPS_) REQUEST_PROPS_ = PropertiesService.getScriptProperties().getProperties() || {};
  var v = REQUEST_PROPS_[key];
  return v === undefined ? null : v;
}
function setScriptProp_(key, value) {
  PropertiesService.getScriptProperties().setProperty(key, value);
  if (REQUEST_PROPS_) REQUEST_PROPS_[key] = value;
}

function invalidateRequestRows_(key) {
  if (key === 'staff') CacheService.getScriptCache().remove(STAFF_CACHE_KEY_);
  delete REQUEST_ROWS_[key];
  Object.keys(REQUEST_ROWS_).forEach(function (k) {
    if (k.indexOf(key + '@') === 0) delete REQUEST_ROWS_[k];
  });
  if (key === 'voids') REQUEST_VOIDED_ = null;
}

// ---------------------------------------------------------------- Web アプリ

function doGet() {
  return HtmlService.createTemplateFromFile('Index')
    .evaluate()
    .setTitle('銀松苑 機能訓練記録')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/**
 * JSON API(ホスティング版フロントエンド用)。
 * iPhone/iPad は GAS の iframe 内でライブカメラを使えないため、
 * フロントエンドを外部の HTTPS サイトに置き、この doPost を fetch で呼ぶ。
 * リクエスト: {fn: API関数名, args: 引数配列, token: 任意の共有トークン}
 *
 * セキュリティ: この API を使うにはウェブアプリを「全員(匿名)」でデプロイする
 * 必要がある。スクリプトプロパティ API_TOKEN を設定すると、一致するトークンを
 * 持つリクエストのみ受け付ける(フロント側の GAS_API_TOKEN に同じ値を設定)。
 */
var API_REGISTRY = {
  // ログイン前に呼べるのはこの3つだけ
  apiPairDevice: { fn: apiPairDevice_, auth: 'none' },
  apiGetStaffList: { fn: apiGetStaffList_, auth: 'none' },
  apiLogin: { fn: apiLogin_, auth: 'none' },

  // 現場職員(staff)も使える: 受付・記録・閲覧
  apiGetSession: { fn: apiGetSession_, auth: 'staff' },
  apiGetBootstrap: { fn: apiGetBootstrap_, auth: 'staff' },
  apiGetTodayCheckins: { fn: apiGetTodayCheckins_, auth: 'staff' },
  apiCheckin: { fn: apiCheckin_, auth: 'staff' },
  apiCheckout: { fn: apiCheckout_, auth: 'staff' },
  apiSetCheckinDayPart: { fn: apiSetCheckinDayPart_, auth: 'staff' },
  apiCancelCheckin: { fn: apiCancelCheckin_, auth: 'staff' },
  apiGetDayResults: { fn: apiGetDayResults_, auth: 'staff' },
  apiRefreshToday: { fn: apiRefreshToday_, auth: 'staff' },
  apiVoidRecord: { fn: apiVoidRecord_, auth: 'staff' },
  apiGetVitalContext: { fn: apiGetVitalContext_, auth: 'staff' },
  apiSaveVitals: { fn: apiSaveVitals_, auth: 'staff' },
  apiSaveExercise: { fn: apiSaveExercise_, auth: 'staff' },
  apiSaveExerciseBatch: { fn: apiSaveExerciseBatch_, auth: 'staff' },
  apiSaveCognitive: { fn: apiSaveCognitive_, auth: 'staff' },
  apiSaveCognitiveSet: { fn: apiSaveCognitiveSet_, auth: 'staff' },
  apiSaveAssessment: { fn: apiSaveAssessment_, auth: 'staff' },
  apiSaveAssessmentBatch: { fn: apiSaveAssessmentBatch_, auth: 'staff' },
  apiGetAssessmentsOn: { fn: apiGetAssessmentsOn_, auth: 'staff' },
  apiEditAssessment: { fn: apiEditAssessment_, auth: 'staff' },
  apiGetTodayExercises: { fn: apiGetTodayExercises_, auth: 'staff' },
  apiSaveBulkExercises: { fn: apiSaveBulkExercises_, auth: 'staff' },
  apiEditExerciseRecord: { fn: apiEditExerciseRecord_, auth: 'staff' },
  apiEditVital: { fn: apiEditVital_, auth: 'staff' },
  apiGetTodayAlerts: { fn: apiGetTodayAlerts_, auth: 'staff' },
  apiGetUserDetail: { fn: apiGetUserDetail_, auth: 'staff' },
  apiGetUserPhotos: { fn: apiGetUserPhotos_, auth: 'staff' },
  apiGetTodayRecords: { fn: apiGetTodayRecords_, auth: 'staff' },
  apiGetUserResults: { fn: apiGetUserResults_, auth: 'staff' },
  apiGetCareDashboard: { fn: apiGetCareDashboard_, auth: 'staff' },
  apiSaveDailyStatus: { fn: apiSaveDailyStatus_, auth: 'staff' },
  apiGetPreviousRecordSet: { fn: apiGetPreviousRecordSet_, auth: 'staff' },
  apiSaveHandoff: { fn: apiSaveHandoff_, auth: 'staff' },
  apiCompleteHandoff: { fn: apiCompleteHandoff_, auth: 'staff' },
  apiSaveGoalProgress: { fn: apiSaveGoalProgress_, auth: 'staff' },
  // 連絡帳: 現場職員が手分けして本文・写真を入力し、来所者分をまとめて印刷する
  apiGetCommunicationBook: { fn: apiGetCommunicationBook_, auth: 'staff' },
  apiGetCommunicationBooks: { fn: apiGetCommunicationBooks_, auth: 'staff' },
  apiSaveNotebookEntry: { fn: apiSaveNotebookEntry_, auth: 'staff' },
  apiMarkNotebooksDone: { fn: apiMarkNotebooksDone_, auth: 'staff' },

  // 管理者(admin)のみ: マスタ編集・帳票
  apiAdminSaveUser: { fn: apiAdminSaveUser_, auth: 'admin' },
  apiAdminDeleteUser: { fn: apiAdminDeleteUser_, auth: 'admin' },
  apiAdminImportUsers: { fn: apiAdminImportUsers_, auth: 'admin' },
  apiAdminGetStaff: { fn: apiAdminGetStaff_, auth: 'admin' },
  apiAdminSaveStaff: { fn: apiAdminSaveStaff_, auth: 'admin' },
  apiAdminDeleteStaff: { fn: apiAdminDeleteStaff_, auth: 'admin' },
  apiAdminSaveCognitiveMenu: { fn: apiAdminSaveCognitiveMenu_, auth: 'admin' },
  apiAdminDeleteCognitiveMenu: { fn: apiAdminDeleteCognitiveMenu_, auth: 'admin' },
  apiAdminSaveExercise: { fn: apiAdminSaveExercise_, auth: 'admin' },
  apiAdminMoveExercise: { fn: apiAdminMoveExercise_, auth: 'admin' },
  apiAdminSaveTemplate: { fn: apiAdminSaveTemplate_, auth: 'admin' },
  apiAdminDeleteTemplate: { fn: apiAdminDeleteTemplate_, auth: 'admin' },
  apiAdminGetNotebookPhrases: { fn: apiAdminGetNotebookPhrases_, auth: 'admin' },
  apiAdminDecideNotebookPhrase: { fn: apiAdminDecideNotebookPhrase_, auth: 'admin' },
  apiGetMonthly: { fn: apiGetMonthly_, auth: 'admin' },
  apiGetMonthlyIndividual: { fn: apiGetMonthlyIndividual_, auth: 'admin' },
  apiVerifyAdmin: { fn: apiVerifyAdmin_, auth: 'admin' },
};

/**
 * APIの実行本体。権限は必ずここ(サーバー側)で判定する。
 * 画面側のメニュー出し分けは利便性のためであり、防御はこの関数が担う。
 */
function dispatch_(fnName, args, session) {
  var entry = API_REGISTRY[String(fnName)];
  if (!entry) throw new Error('不明なAPI: ' + fnName);
  CURRENT_STAFF_ = null;
  if (entry.auth !== 'none') {
    var staff = verifySession_(session);
    if (entry.auth === 'admin' && staff.role !== 'admin') {
      throw new Error('この操作は管理者のみ実行できます');
    }
    CURRENT_STAFF_ = staff;
  }
  return entry.fn.apply(null, args || []);
}

/** GAS(HtmlService)版クライアントからの唯一の入口 */
function apiCall(fnName, args, session, facility) {
  resetRequestCache_();
  if (fnName === 'apiGetStaffList' || fnName === 'apiLogin') requireFacilityCode_(facility);
  ensureSchema_();
  seedDemoEnvironment_(); // デモのスプレッドシートだけ初回に架空のデータを入れる(本番では何もしない)
  removeSampleDataOnce_(); // 最初の動作確認用の見本データを1回だけ消す(2026-11-12。消し終えたら何もしない)
  return dispatch_(fnName, args, session);
}

/**
 * 施設コードの照合。
 * ログイン前に呼べるAPI(職員一覧・ログイン)は、配布リンクに含まれる施設コードを
 * 必須にして、URLを知っただけの第三者が職員の氏名一覧を取得できないようにする。
 * スクリプトプロパティ FACILITY_CODE が未設定なら照合しない(移行期間用)。
 */
function requireFacilityCode_(code) {
  var expected = scriptProp_('FACILITY_CODE') || '';
  if (!expected) return;
  if (String(code || '').trim().toLowerCase() !== expected.trim().toLowerCase()) {
    throw new Error('施設コードが違います。管理者から配布されたリンクから開いてください');
  }
}

function doPost(e) {
  var result;
  try {
    resetRequestCache_();
    var body = JSON.parse(e.postData.contents);
    var token = scriptProp_('API_TOKEN');
    var requestedFn = String(body.fn || '');
    // 新しい端末は管理者PINで一度だけペアリングできる。通常APIは共有トークン必須。
    if (token && body.token !== token && requestedFn !== 'apiPairDevice') throw new Error('認証エラー');
    // ログイン前に触れるAPIは施設コードで保護する(ログイン後はセッションで判定)
    if (requestedFn === 'apiGetStaffList' || requestedFn === 'apiLogin' ||
        requestedFn === 'apiPairDevice') {
      requireFacilityCode_(body.facility);
    }
    requireSameEnvironment_(body.env);
    ensureSchema_();
    seedDemoEnvironment_(); // デモのスプレッドシートだけ初回に架空のデータを入れる(本番では何もしない)
    removeSampleDataOnce_(); // 最初の動作確認用の見本データを1回だけ消す(2026-11-12。消し終えたら何もしない)
    result = { ok: true, data: dispatch_(requestedFn, body.args, body.session) };
  } catch (err) {
    result = { ok: false, error: String((err && err.message) || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(result))
    .setMimeType(ContentService.MimeType.JSON);
}

// ---------------------------------------------------------------- ユーティリティ

function getSs_() {
  if (REQUEST_SS_) return REQUEST_SS_;
  var id = scriptProp_('SPREADSHEET_ID');
  if (id) {
    REQUEST_SS_ = SpreadsheetApp.openById(id);
    return REQUEST_SS_;
  }
  var active = SpreadsheetApp.getActive();
  if (active) {
    REQUEST_SS_ = active;
    return REQUEST_SS_;
  }
  throw new Error('データベースが未作成です。エディタで setup() を実行してください。');
}

function sheet_(key) {
  var sh = getSs_().getSheetByName(SHEETS[key]);
  if (!sh) throw new Error('シート「' + SHEETS[key] + '」がありません。setup() を実行してください。');
  return sh;
}

/** シートの列数が足りなければ右端に空の列を足す(新しいシートは26列しかなく、利用者は31列使う) */
function ensureColumns_(sh, width) {
  var max = sh.getMaxColumns();
  if (max < width) sh.insertColumnsAfter(max, width - max);
}

/**
 * 新しい記録項目を既存データベースへ安全に追加する。
 * 既存列は同じ順序のまま末尾へ拡張するため、過去データは失われない。
 */
var SCHEMA_VERSION = '12';

function ensureSchema_() {
  ensureSchemaColumns_();
  // 脳トレメニューの入れ替え(2026-11-16)は見出しを変えないので SCHEMA_VERSION は上げず、別の印で1回だけ行う
  ensureFieldCognitiveMenu_();
  // 種目マスタの入れ替え(2026-12-13 現場のボードの項目に合わせる)も同じく別の印で1回だけ
  ensureFieldExerciseList_();
}

function ensureSchemaColumns_() {
  if (scriptProp_('SCHEMA_VERSION') === SCHEMA_VERSION) return;
  var props = PropertiesService.getScriptProperties();
  var cache = CacheService.getScriptCache();
  if (cache.get('schema-v' + SCHEMA_VERSION)) {
    props.setProperty('SCHEMA_VERSION', SCHEMA_VERSION);
    return;
  }
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var ss = getSs_();
    Object.keys(SHEETS).forEach(function (key) {
      var sh = ss.getSheetByName(SHEETS[key]) || ss.insertSheet(SHEETS[key]);
      var lastCol = sh.getLastColumn();
      if (lastCol > 0 && sh.getLastRow() > 0) {
        var current = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
        for (var i = 0; i < current.length; i++) {
          var actual = String(current[i] || '').trim();
          if (!actual) continue;
          var expected = HEADERS[key][i] || (TRAILING_HEADERS[key] || [])[i - HEADERS[key].length];
          var aliases = HEADER_ALIASES[key] && HEADER_ALIASES[key][i];
          if (!expected || (actual !== expected && (!aliases || aliases.indexOf(actual) < 0))) {
            throw new Error('シート「' + SHEETS[key] + '」の' + (i + 1) + '列目が想定外です。自動変更を中止しました。');
          }
        }
      }
      ensureColumns_(sh, HEADERS[key].length);
      // 種目マスタに「有効」列がまだない(v10以前) → 列を足したあとで現場の運動一覧に合わせる
      var addExerciseActive = key === 'exercises' && sh.getLastRow() >= 2 && lastCol < HEADERS.exercises.length;
      sh.getRange(1, 1, Math.max(2, sh.getLastRow()), HEADERS[key].length).setNumberFormat('@');
      sh.getRange(1, 1, 1, HEADERS[key].length).setValues([HEADERS[key]])
        .setFontWeight('bold').setBackground('#E3F1E1');
      sh.setFrozenRows(1);
      // 脳トレメニューが空なら標準の選択肢を投入する(あとから管理画面で追加・変更できる)
      if (key === 'cognitiveMenu' && sh.getLastRow() < 2) {
        var seed = FIELD_COGNITIVE_MENU.map(function (name, i) { return ['cm' + (i + 1), name]; });
        sh.getRange(2, 1, seed.length, 3).setNumberFormat('@')
          .setValues(seed.map(function (r) { return [r[0], r[1], 'true']; }));
      }
      if (key === 'templates' && sh.getLastRow() < 2) {
        var templateSeed = [
          ['tpl1', 'vital', '体調良好', 'true'],
          ['tpl2', 'vital', '体調変わりなく過ごされています', 'true'],
          ['tpl3', 'exercise', '体調に合わせて運動量を調整しました', 'true'],
          ['tpl4', 'cognitive', '集中して取り組まれました', 'true'],
          ['tpl5', 'notebook', '本日も穏やかに過ごされました', 'true'],
          ['tpl6', 'handoff', '次回来所時に状態を確認してください', 'true']
        ];
        sh.getRange(2, 1, templateSeed.length, 4).setNumberFormat('@').setValues(templateSeed);
      }
      // 15分×4コマの1コマ目に使う「準備運動」は必ず種目マスタに用意する。
      if (key === 'exercises') {
        var hasPreparation = false;
        if (sh.getLastRow() >= 2) {
          sh.getRange(2, 1, sh.getLastRow() - 1, 1).getDisplayValues().forEach(function (r) {
            if (String(r[0]) === 'prep') hasPreparation = true;
          });
        }
        if (!hasPreparation) {
          sh.getRange(sh.getLastRow() + 1, 1, 1, 6).setNumberFormat('@')
            .setValues([['prep', '準備運動', '準備運動', '実施時間', '15分', '']]);
          invalidateRequestRows_('exercises');
          CacheService.getScriptCache().remove('master-v4-exercises');
        }
        if (addExerciseActive) applyFieldExerciseList_(sh);
      }
    });
    props.setProperty('SCHEMA_VERSION', SCHEMA_VERSION);
    cache.put('schema-v' + SCHEMA_VERSION, '1', 21600);
  } finally {
    lock.releaseLock();
  }
}

/**
 * 現場の「実施した運動」一覧。この順でプルダウンに並べる。
 * 2026-10-28 職員より → 2026-12-13 現場のボードの項目カードに合わせて入れ替え(原山さん了承。ボードに2枚ある「ペダル運動」は1つ)。
 * 「その他」は自由入力(ID other)。準備運動(prep)は1コマ目に自動で入るので一覧には出さない。
 * 一覧を変えたら FIELD_EXERCISE_LIST_PROP の日付も変える(本番の種目マスタを1回だけ入れ替え直す印)。
 */
var FIELD_EXERCISE_LIST = [
  '足浴', 'ペダル運動', 'ボール運動', 'タオル運動', '介護整体', 'トレーニングパチンコ', 'ロープ運動（肩・腕運動）',
  '歩行練習', 'マッサージ機', '体力測定', '棒体操', '筋力トレーニング', '棒踏み体操', '脳トレ',
  'バランス練習', 'ストレッチ', 'ステップ運動', '手先の運動', '口腔体操',
];
var FIELD_EXERCISE_LIST_PROP = 'EX_LIST_FIELD_20261213'; // 入れ替え済みの印(スクリプトプロパティ)
/**
 * 呼び名だけ変わった種目(新しい名前 → 前の名前)。2026-12-13 原山さん決定「A：名前を変えるだけ」。
 * 前の名前の行のIDをそのまま使って名前だけ書き換えるので、過去の記録・月の集計・グラフは同じ種目として続く
 * (過去の記録も新しい名前で表示される)。新しい名前の行がすでにあるときは、そちらを使い、前の名前の行は停止になる
 */
var FIELD_EXERCISE_RENAMES = {
  'ペダル運動': '自転車運動',
  'タオル運動': 'タオルを用いた運動',
};
var OTHER_EXERCISE_ID = 'other';

/** 表記ゆれ(全角半角・空白)を無視して種目名を比べる */
function exerciseNameKey_(name) {
  return String(name || '').normalize('NFKC').replace(/[\s　]/g, '');
}

/** 種目マスタを現場の一覧に1回だけ合わせる(2026-12-13)。済んでいれば何もしない。失敗してもログインや記録は止めない */
function ensureFieldExerciseList_() {
  if (scriptProp_(FIELD_EXERCISE_LIST_PROP)) return;
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return;
  try {
    if (PropertiesService.getScriptProperties().getProperty(FIELD_EXERCISE_LIST_PROP)) return;
    if (applyFieldExerciseList_(sheet_('exercises'))) setScriptProp_(FIELD_EXERCISE_LIST_PROP, new Date().toISOString());
  } catch (e) {
    console.error('種目マスタの入れ替えに失敗(次の通信でやり直す): ' + (e && e.message));
  } finally {
    lock.releaseLock();
  }
}

/**
 * 種目マスタを現場の一覧に合わせる(「有効」列を足すとき・2026-12-13 の入れ替えで1回ずつ)。入れ替えたら true、
 * 見出しが想定と違えば何も書かずに false。
 * 名前が一致する既存の種目(全角半角・空白は無視)はIDをそのまま使い(過去の記録とつながる。名前は変えない)。FIELD_EXERCISE_RENAMES の
 * 前の名前の行は、IDをそのままに名前だけ新しくする。どちらもない種目は新しいIDで追加、
 * 一覧にない旧種目は消さずに「有効=false」にする(過去の記録の名前の表示に使う)。並びは 準備運動 → 一覧の順 → その他 → 停止中。
 * IDが空の行(手で名前だけ入れた行。アプリは読まない)は、元のまま一番後ろに残す。
 * 書き込みは空白で埋めた1つの表を1回で書く(途中で失敗しても種目が消えた状態を残さない)。何度実行しても同じ結果になる。
 */
function applyFieldExerciseList_(sh) {
  var width = HEADERS.exercises.length;
  var last = Math.max(1, sh.getLastRow());
  var values = sh.getRange(1, 1, last, width).getValues().map(function (r) {
    return r.map(function (v) { return String(v == null ? '' : v); });
  });
  for (var h = 0; h < width; h++) {
    if (values[0][h] !== HEADERS.exercises[h]) {
      console.error('種目マスタの見出しが想定と違うため、入れ替えをしませんでした(' + (h + 1) + '列目「' + values[0][h] + '」)');
      return false;
    }
  }
  var body = values.slice(1);
  var rows = body.filter(function (r) { return r[0] !== ''; });
  var noId = body.filter(function (r) { return r[0] === '' && r.join('') !== ''; });
  var byKey = {};
  var used = {};
  rows.forEach(function (r) {
    if (r[0] === 'prep' || r[0] === OTHER_EXERCISE_ID) return;
    if (!byKey[exerciseNameKey_(r[1])]) byKey[exerciseNameKey_(r[1])] = r;
  });
  var stamp = Date.now().toString(36);
  function newRow(id, name) { return [id, name, name, '実施時間', '15分', '', 'true']; }
  var prep = rows.filter(function (r) { return r[0] === 'prep'; })[0] || newRow('prep', '準備運動');
  prep[6] = 'true';
  used.prep = true;
  var ordered = [prep];
  FIELD_EXERCISE_LIST.forEach(function (name, i) {
    var hit = byKey[exerciseNameKey_(name)];
    var oldName = FIELD_EXERCISE_RENAMES[name];
    if ((!hit || used[hit[0]]) && oldName) {
      var prev = byKey[exerciseNameKey_(oldName)];
      if (prev && !used[prev[0]]) {
        // 呼び名だけ変わった種目: IDはそのまま、名前(と、前の名前と同じだった短縮名)を新しい名前に
        if (exerciseNameKey_(prev[2]) === exerciseNameKey_(prev[1]) || prev[2] === '') prev[2] = name;
        prev[1] = name;
        hit = prev;
      }
    }
    if (hit && !used[hit[0]]) { hit[6] = 'true'; used[hit[0]] = true; ordered.push(hit); }
    else ordered.push(newRow('ex' + stamp + ('0' + i).slice(-2), name));
  });
  var other = rows.filter(function (r) { return r[0] === OTHER_EXERCISE_ID; })[0] || newRow(OTHER_EXERCISE_ID, 'その他');
  other[6] = 'true';
  used[OTHER_EXERCISE_ID] = true;
  ordered.push(other);
  rows.forEach(function (r) {
    if (used[r[0]]) return;
    used[r[0]] = true;
    r[6] = 'false';
    ordered.push(r);
  });
  noId.forEach(function (r) { ordered.push(r); });
  ordered = ordered.map(function (r) { r = r.slice(); while (r.length < width) r.push(''); return r.slice(0, width); });
  // 前より行が減ったときは残りを空白で埋めて、同じ1回の書き込みで消す
  var height = Math.max(body.length, ordered.length);
  while (ordered.length < height) ordered.push(Array.apply(null, Array(width)).map(function () { return ''; }));
  sh.getRange(2, 1, height, width).setNumberFormat('@').setValues(ordered);
  invalidateRequestRows_('exercises');
  CacheService.getScriptCache().remove('master-v4-exercises');
  return true;
}

/**
 * 脳トレメニューの一覧(2026-11-16 弐番館の職員より。原山さん了承)。この順でプルダウンに並べる。
 * 「その他(記載式)」は画面に組み込みの自由記載(__free__)なので、ここには入れない。
 */
var FIELD_COGNITIVE_MENU = [
  '箸つまみ', '顔合わせ', '置き換え課題', 'エルジパズル', '紅白パズル', '白黒パズル', '輪かけ', 'ペグボード',
  '計算コマ置き（＋−）', '計算コマ置き（×÷）', 'ナンプレ',
];
var COG_MENU_PROP = 'COG_MENU_FIELD_20261116'; // 入れ替え済みの印(スクリプトプロパティ)

/** 脳トレメニューを現場の一覧に1回だけ合わせる。済んでいれば何もしない */
function ensureFieldCognitiveMenu_() {
  if (scriptProp_(COG_MENU_PROP)) return;
  // ログインの通信でも通るため、入れ替えに失敗してもログインや記録は止めない(印を付けず、次の通信でやり直す)
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return;
  try {
    // ほかの通信が先に入れ替えたかもしれないので、ロックを取ってから読み直す
    if (PropertiesService.getScriptProperties().getProperty(COG_MENU_PROP)) return;
    // 見出しが違うときは書かず、印も付けない(見出しを直せば次の通信で入れ替わる)
    if (applyFieldCognitiveMenu_(sheet_('cognitiveMenu'))) setScriptProp_(COG_MENU_PROP, new Date().toISOString());
  } catch (e) {
    console.error('脳トレメニューの入れ替えに失敗(次の通信でやり直す): ' + (e && e.message));
  } finally {
    lock.releaseLock();
  }
}

/**
 * 脳トレメニューのシートを現場の一覧に並べ替える。入れ替えたら true、見出しが想定と違えば何も書かずに false。
 * 名前が同じ(全角半角・空白は無視)既存のメニューはIDを引き継いで有効にし、ないものは追加、
 * 一覧にない今のメニューは消さずに「有効=false」(停止)にして後ろへ回す。
 * IDが空の行(手で名前だけ入れた行。アプリは読まない)は、元のまま一番後ろに残す。
 * 書き込みは空白で埋めた1つの表を1回で書く(途中で失敗しても旧メニューが消えた状態を残さない・
 * 書いている間にほかの端末が空のメニューを読まない)。
 * 脳トレ記録には名前そのものが入っているので、過去の記録の表示は変わらない。何度実行しても同じ結果になる。
 */
function applyFieldCognitiveMenu_(sh) {
  var width = HEADERS.cognitiveMenu.length;
  var last = Math.max(1, sh.getLastRow());
  var values = sh.getRange(1, 1, last, width).getValues().map(function (r) {
    return r.map(function (v) { return String(v == null ? '' : v); });
  });
  var head = values[0];
  for (var h = 0; h < width; h++) {
    if (head[h] !== HEADERS.cognitiveMenu[h]) {
      console.error('脳トレメニューの見出しが想定と違うため、入れ替えをしませんでした(' + (h + 1) + '列目「' + head[h] + '」)');
      return false;
    }
  }
  var body = values.slice(1);
  var rows = body.filter(function (r) { return r[0] !== ''; });
  var noId = body.filter(function (r) { return r[0] === '' && r.join('') !== ''; });
  var byKey = {};
  rows.forEach(function (r) { var k = exerciseNameKey_(r[1]); if (!byKey[k]) byKey[k] = r; });
  var used = {};
  var stamp = Date.now().toString(36);
  var ordered = FIELD_COGNITIVE_MENU.map(function (name, i) {
    var hit = byKey[exerciseNameKey_(name)];
    if (hit && !used[hit[0]]) { used[hit[0]] = true; return [hit[0], name, 'true']; }
    return ['cm' + stamp + ('0' + i).slice(-2), name, 'true'];
  });
  rows.forEach(function (r) {
    if (used[r[0]]) return;
    ordered.push([r[0], r[1], 'false']);
  });
  noId.forEach(function (r) { ordered.push(r.slice(0, width)); });
  // 前より行が減ったときは残りを空白で埋めて、同じ1回の書き込みで消す
  var height = Math.max(body.length, ordered.length);
  while (ordered.length < height) ordered.push(Array.apply(null, Array(width)).map(function () { return ''; }));
  sh.getRange(2, 1, height, width).setNumberFormat('@').setValues(ordered);
  invalidateRequestRows_('cognitiveMenu');
  return true;
}

function todayStr_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

function nowTime_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'H:mm');
}

function dateStr_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  return String(v);
}

function validDateStr_(value) {
  var text = dateStr_(value);
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) throw new Error('日付の形式が正しくありません。');
  var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (d.getFullYear() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) {
    throw new Error('存在しない日付です。');
  }
  return text;
}

/** 日付の文字列(yyyy-MM-dd)を days 日ずらす */
function shiftDateStr_(date, days) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date));
  var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days);
  return Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

/**
 * 1年前の同じ日(暦で数える。2/29 の1年前は 2/28)。2026-11-22 点検の指摘: 365日で数えると、2/29 をはさむ年に1年前の同じ日が選べない
 */
function oneYearBeforeStr_(date) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date));
  var y = Number(m[1]) - 1;
  var last = new Date(y, Number(m[2]), 0).getDate();
  return y + '-' + m[2] + '-' + ('0' + Math.min(Number(m[3]), last)).slice(-2);
}

/**
 * 脳トレ・HDS-R・MMSE・体力測定の測定日・実施日(2026-11-22 現場要望「実際の測定日を指定して保存」「過去のデータを入れたい」)。
 * 空なら今日。明日以降と、1年前の同じ日より前は断る(原山さん 11/22 決定)。
 * 機能訓練(運動)とバイタルは対象外で、今までどおり当日だけ
 */
function recordDateFor_(value) {
  var today = todayStr_();
  var text = String(value == null ? '' : value).trim();
  if (!text) return today;
  var date = validDateStr_(text);
  if (date > today) throw new Error('明日以降の日付では記録できません。');
  if (date < oneYearBeforeStr_(today)) throw new Error('記録できるのは1年前までです。');
  return date;
}

/**
 * 記録の行の右に入力日時を足す(TRAILING_HEADERS)。当日以外の日付の記録は、入力日時を残せなければ保存しない
 * (あとから入力した印を残す決め)。当日の記録は、列が使えなくても保存は止めない。row はロックの中で書く前に渡す
 */
function withEnteredAt_(key, row, date, stamp) {
  try {
    ensureTrailingHeader_(sheet_(key), key);
    return row.concat([stamp]);
  } catch (e) {
    if (date !== todayStr_()) throw e;
    return row;
  }
}

function timeStr_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'H:mm');
  return String(v);
}

function newId_() {
  return Utilities.getUuid();
}

function splitCsv_(v) {
  return String(v || '')
    .split(',')
    .map(function (s) { return s.trim(); })
    .filter(String);
}

/** ヘッダー行を除く全行を取得(空行=1列目が空の行は除外) */
function rows_(key) {
  if (REQUEST_ROWS_[key]) return REQUEST_ROWS_[key];
  var sh = sheet_(key);
  var last = sh.getLastRow();
  if (last < 2) {
    REQUEST_ROWS_[key] = [];
    return REQUEST_ROWS_[key];
  }
  // 見出しの確認と中身を1回の読み取りで済ませる(以前は見出しと中身で2回読んでいた)
  var values = sh.getRange(1, 1, last, readWidth_(sh, key)).getValues();
  checkHeaderRow_(values[0], key);
  REQUEST_ROWS_[key] = values.slice(1)
    .filter(function (r) { return String(r[0]) !== ''; });
  return REQUEST_ROWS_[key];
}

/** マスタ編集ミス(列の挿入・並べ替え)を早期検知する */
function checkHeader_(sh, key) {
  checkHeaderRow_(sh.getRange(1, 1, 1, HEADERS[key].length).getValues()[0], key);
}

function checkHeaderRow_(head, key) {
  for (var i = 0; i < HEADERS[key].length; i++) {
    if (String(head[i]) !== HEADERS[key][i]) {
      throw new Error('シート「' + SHEETS[key] + '」の列構成が変更されています(' +
        (i + 1) + '列目が「' + head[i] + '」)。列は並べ替えず、ヘッダーを元に戻してください。');
    }
  }
}

/**
 * 1行追記。appendRow はセル値を数式・日付として解釈するため、
 * 書式'@'を明示指定した setValues で文字列のまま書き込む(1000行超対策)。
 */
function appendRow_(key, row) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    appendRowNoLock_(key, row);
  } finally {
    lock.releaseLock();
  }
}

function appendRowNoLock_(key, row) {
  var sh = sheet_(key);
  sh.getRange(sh.getLastRow() + 1, 1, 1, row.length)
    .setNumberFormat('@')
    .setValues([row.map(String)]);
  invalidateRequestRows_(key);
  if (key === 'users' || key === 'exercises') {
    CacheService.getScriptCache().remove('master-v4-' + key);
  }
}

/**
 * 直した記録を、元の記録のすぐ下の行に入れる(ロックの中で呼ぶ。2026-12-18 現場要望「直しても運動の順番が変わらないように」)。
 * 同じ時刻の記録は行の順に並ぶため、一番下に足すと直した運動が最後に回っていた。
 * 元の行が見つからないとき・元の行が一番下のときは、今までどおり一番下に足す。列は増やさない(前の版へ戻しても読める)。
 */
function insertRowAfterIdNoLock_(key, afterId, row) {
  var sh = sheet_(key);
  var last = sh.getLastRow();
  var at = -1;
  if (last >= 2) {
    var ids = sh.getRange(2, 1, last - 1, 1).getValues();
    for (var i = ids.length - 1; i >= 0; i--) {
      if (String(ids[i][0]) === String(afterId)) { at = i + 2; break; }
    }
  }
  if (at < 2 || at >= last) return appendRowNoLock_(key, row);
  sh.insertRowsAfter(at, 1);
  sh.getRange(at + 1, 1, 1, row.length)
    .setNumberFormat('@')
    .setValues([row.map(String)]);
  invalidateRequestRows_(key);
}

// ---------------------------------------------------------------- 変換

function toUser_(r) {
  var u = {
    id: String(r[0]), name: String(r[1]), age: Number(r[2]), careLevel: String(r[3]),
    scheduleLabel: String(r[4]), plan: splitCsv_(r[5]), qrCode: String(r[6]),
    kana: String(r[7] || ''), goal: String(r[8] || ''),
    medicalHistory: String(r[9] || ''), precautions: String(r[10] || ''),
    // 写真本体は一覧に含めない(通信量とキャッシュ上限のため)。apiGetUserPhotos で別途取得する
    hasPhoto: String(r[11] || '') !== '',
  };
  USER_EXTRA_FIELDS.forEach(function (f, i) { u[f[0]] = String(r[12 + i] == null ? '' : r[12 + i]); });
  u.birthDate = dateStr_(r[13] == null ? '' : r[13]);
  if (u.status !== '利用終了') u.status = '利用中';
  // 生年月日があれば年齢は今日の時点で計算する(年齢の列は登録したときの値のまま)
  var calc = ageFromBirth_(u.birthDate, todayStr_());
  if (calc !== null) u.age = calc;
  return u;
}

/**
 * 利用者マスタの13列目から右の項目(壱番館と同じ項目。2026-11-10 原山さん)。[キー, 文字数の上限, 選べる値(空欄も可)]
 * 並びはシートの列の順(HEADERS.users の13列目から)と同じにする。
 */
var USER_EXTRA_FIELDS = [
  ['gender', 10, ['男性', '女性', 'その他']],
  ['birthDate', 10],
  ['userCategory', 20, ['ケアハウス入居者', '外部利用']],
  ['note', 500],
  ['weekdayUsage', 100],
  ['allergies', 200],
  ['mealForm', 100],
  ['careNotes', 500],
  ['alertLevel', 10, ['通常', '注意', '重要']],
  ['primaryDoctor', 200],
  ['emergencyName', 60],
  ['emergencyRelation', 30],
  ['emergencyPhone', 30],
  ['address', 200],
  ['careOffice', 100],
  ['careManager', 60],
  ['careManagerPhone', 30],
  ['status', 10, ['利用中', '利用終了']],
  ['endDate', 10],
];

/** 'yyyy-MM-dd' の生年月日から、today('yyyy-MM-dd')時点の満年齢。読めなければ null */
function ageFromBirth_(birth, today) {
  var b = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(birth || ''));
  var t = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(today || ''));
  if (!b || !t) return null;
  var age = Number(t[1]) - Number(b[1]) - ((Number(t[2]) < Number(b[2]) || (t[2] === b[2] && Number(t[3]) < Number(b[3]))) ? 1 : 0);
  return age >= 0 && age <= 130 ? age : null;
}

/**
 * 13列目から右の項目を確かめて、シートに書く順の配列にする。
 * 送られてこなかった項目(古い画面からの保存など)は before(今のシートの値)のまま残す。
 */
function userExtraRow_(u, before) {
  u = u || {};
  var out = USER_EXTRA_FIELDS.map(function (f, i) {
    var given = u[f[0]];
    if (given === undefined && before) return String(before[i] == null ? '' : dateStr_(before[i]));
    var v = safeText_(String(given == null ? '' : given), f[1]);
    if (v && f[2] && f[2].indexOf(v) < 0) throw new Error('「' + HEADERS.users[12 + USER_EXTRA_FIELDS.indexOf(f)] + '」の値が正しくありません');
    return v;
  });
  var at = function (key) { for (var i = 0; i < USER_EXTRA_FIELDS.length; i++) if (USER_EXTRA_FIELDS[i][0] === key) return i; return -1; };
  ['birthDate', 'endDate'].forEach(function (key) {
    var v = out[at(key)];
    if (v && (!/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(new Date(v + 'T00:00:00').getTime()))) throw new Error((key === 'birthDate' ? '生年月日' : '利用終了日') + 'の形式が正しくありません');
  });
  var statusAt = at('status');
  if (!out[statusAt]) out[statusAt] = '利用中';
  if (out[statusAt] === '利用終了') { if (!out[at('endDate')]) out[at('endDate')] = todayStr_(); }
  else out[at('endDate')] = '';
  return out;
}

function toExercise_(r) {
  return {
    id: String(r[0]), name: String(r[1]), shortName: String(r[2]),
    amountLabel: String(r[3]), amountOptions: splitCsv_(r[4]), qrCode: String(r[5]),
    active: String(r[6] == null ? '' : r[6]) !== 'false', // 空欄は有効(旧版の行)
  };
}

function toCheckin_(r) {
  return {
    id: String(r[0]), date: dateStr_(r[1]), time: timeStr_(r[2]), userId: String(r[3]),
    checkoutTime: String(r[4] || ''), transport: String(r[5] || ''),
    // 受付で選んだ午前の部・午後の部(振替など、登録の区分で決まらない方だけ)。空なら受付の時刻で分ける
    dayPart: normalizeDayPart_(r[7]),
  };
}

function numOrNull_(v) {
  var s = String(v);
  return s === '' ? null : Number(s);
}

function toVital_(r) {
  return {
    id: String(r[0]), date: dateStr_(r[1]), time: timeStr_(r[2]), userId: String(r[3]),
    systolic: Number(r[4]), diastolic: Number(r[5]), pulse: Number(r[6]),
    // 体温は2回目以降の測定では空のことがある(2026-11-04 現場要望)。空は 0 ではなく null
    temp: numOrNull_(r[7] == null ? '' : r[7]), spo2: numOrNull_(r[8]), weight: numOrNull_(r[9]),
    flagged: String(r[10]) === 'true', alerts: String(r[11] || '') ? String(r[11]).split(' / ') : [],
    conditionNote: String(r[12] || ''),
  };
}

function toRecord_(r) {
  return {
    id: String(r[0]), date: dateStr_(r[1]), time: timeStr_(r[2]), userId: String(r[3]),
    exerciseId: String(r[4]), amount: String(r[5]), load: String(r[6]), note: String(r[7] || ''),
  };
}

function toCognitive_(r) {
  return {
    id: String(r[0]), date: dateStr_(r[1]), time: timeStr_(r[2]), userId: String(r[3]),
    activity: String(r[4] || ''), note: String(r[5] || ''),
    durationMinutes: numOrNull_(r[7] == null ? '' : r[7]),
    metricValue: numOrNull_(r[8] == null ? '' : r[8]), metricUnit: String(r[9] || ''),
    enteredAt: String(r[10] || ''), // 入力日時(2026-11-22〜。それより前の行は空)
    level: String(r[11] == null ? '' : r[11]), // 教材のレベル(2026-11-25〜。それより前の行は空)
    number: String(r[12] == null ? '' : r[12]), // プリントの番号(2026-11-25〜)
  };
}

function toAssessment_(r) {
  return {
    id: String(r[0]), date: dateStr_(r[1]), userId: String(r[2]), type: String(r[3]),
    result: String(r[4] || ''), detail: String(r[5] || ''),
    item: String(r[7] || ''), // 体力測定の種目名(TUG・握力など)
    enteredAt: String(r[8] || ''), // 入力日時(2026-11-22〜。それより前の行は空)
  };
}

function boolCell_(v) { return String(v) === 'true'; }

function toDailyStatus_(r) {
  return {
    id: String(r[0]), date: dateStr_(r[1]), userId: String(r[2]),
    bathed: boolCell_(r[3]), mealDone: boolCell_(r[4]), notebookDone: boolCell_(r[5]),
    updatedBy: String(r[6] || ''), updatedAt: String(r[7] || ''),
  };
}

function toHandoff_(r) {
  return {
    id: String(r[0]), createdDate: dateStr_(r[1]), targetDate: dateStr_(r[2]),
    userId: String(r[3]), category: String(r[4] || ''), text: String(r[5] || ''),
    status: String(r[6] || 'open'), createdBy: String(r[7] || ''),
    completedAt: String(r[8] || ''), completedBy: String(r[9] || ''),
  };
}

function toTemplate_(r) {
  return { id: String(r[0]), kind: String(r[1]), text: String(r[2]), active: String(r[3]) !== 'false' };
}

function toGoal_(r) {
  return {
    id: String(r[0]), userId: String(r[1]), goal: String(r[2]), startDate: dateStr_(r[3]),
    deadline: String(r[4] || ''), status: String(r[5] || '継続'), progress: Number(r[6]) || 0,
    note: String(r[7] || ''), updatedDate: dateStr_(r[8]), updatedBy: String(r[9] || ''),
  };
}

function cachedMaster_(key, converter) {
  var cache = CacheService.getScriptCache();
  var cacheKey = 'master-v4-' + key;
  var saved = cache.get(cacheKey);
  if (saved) {
    try { return JSON.parse(saved); } catch (e) {}
  }
  var data = rows_(key).map(converter);
  var json = JSON.stringify(data);
  if (json.length < 90000) cache.put(cacheKey, json, 300);
  return data;
}

function userSortKey_(u) {
  return String(u.kana || u.name || '').replace(/[\s　]/g, '');
}

/** 利用者をふりがな(未登録は氏名)の五十音順で返す。シートの行順に依存しない。 */
function allUsers_() {
  return cachedMaster_('users', toUser_).slice().sort(function (a, b) {
    var ka = userSortKey_(a);
    var kb = userSortKey_(b);
    if (ka === kb) return String(a.id) < String(b.id) ? -1 : 1;
    return ka < kb ? -1 : 1;
  });
}
function allExercises_() { return cachedMaster_('exercises', toExercise_); }

function toCognitiveMenu_(r) {
  return { id: String(r[0]), name: String(r[1]), active: String(r[2]) !== 'false' };
}
function allCognitiveMenu_() { return rows_('cognitiveMenu').map(toCognitiveMenu_); }

/** 取り消し済み記録のIDセット */
function voidedIds_() {
  if (REQUEST_VOIDED_) return REQUEST_VOIDED_;
  var set = {};
  rows_('voids').forEach(function (r) { set[String(r[0])] = true; });
  REQUEST_VOIDED_ = set;
  return REQUEST_VOIDED_;
}

function notVoided_(list) {
  var voided = voidedIds_();
  return list.filter(function (x) { return !voided[x.id]; });
}

/**
 * 指定日の行だけを読む(B列=日付の1列だけを読んで該当行を探し、その範囲だけ全列を getValues する)。
 * 記録シートは日々増えていくため、当日分しか使わない画面で全行・全列を読むと、運用が長くなるほど遅くなる。
 * 行の並び順には依存しない(手で並べ替えられていても正しく拾える)。
 * TextFinder は表示形式で照合するため、手入力で日付型になったセルを取りこぼす。そのため値で比較する。
 */
function rowsOnDate_(key, date) {
  var cacheKey = key + '@' + date;
  if (REQUEST_ROWS_[cacheKey]) return REQUEST_ROWS_[cacheKey];
  if (REQUEST_ROWS_[key]) {
    // 同じリクエストで全行を読み済みなら、それを絞り込むだけにする
    REQUEST_ROWS_[cacheKey] = REQUEST_ROWS_[key].filter(function (r) { return dateStr_(r[1]) === date; });
    return REQUEST_ROWS_[cacheKey];
  }
  var sh = sheet_(key);
  var last = sh.getLastRow();
  var result = [];
  if (last >= 2) {
    checkHeader_(sh, key);
    var found = [];
    sh.getRange(2, 2, last - 1, 1).getValues().forEach(function (r, i) {
      if (dateStr_(r[0]) === date) found.push(i + 2);
    });
    var width = readWidth_(sh, key);
    // 近い行はまとめて1回で読む(当日分は通常シート末尾に連続している)
    var start = 0;
    for (var i = 1; i <= found.length; i++) {
      if (i === found.length || found[i] - found[i - 1] > 30) {
        var from = found[start], to = found[i - 1];
        sh.getRange(from, 1, to - from + 1, width).getValues().forEach(function (r) {
          if (String(r[0]) !== '' && dateStr_(r[1]) === date) result.push(r);
        });
        start = i;
      }
    }
  }
  REQUEST_ROWS_[cacheKey] = result;
  return result;
}

function checkinsOn_(date) { return notVoided_(rowsOnDate_('checkins', date).map(toCheckin_)); }
function vitalsOn_(date) { return notVoided_(rowsOnDate_('vitals', date).map(toVital_)); }
function recordsOn_(date) { return notVoided_(rowsOnDate_('records', date).map(toRecord_)); }
function cognitiveOn_(date) { return notVoided_(rowsOnDate_('cognitive', date).map(toCognitive_)); }
function assessmentsOn_(date) { return notVoided_(rowsOnDate_('assessments', date).map(toAssessment_)); }
function dailyStatusOn_(date) { return rowsOnDate_('dailyStatus', date).map(toDailyStatus_); }

function allCheckins_() { return notVoided_(rows_('checkins').map(toCheckin_)); }
function allVitals_() { return notVoided_(rows_('vitals').map(toVital_)); }
function allRecords_() { return notVoided_(rows_('records').map(toRecord_)); }
function allCognitive_() { return notVoided_(rows_('cognitive').map(toCognitive_)); }
function allAssessments_() { return notVoided_(rows_('assessments').map(toAssessment_)); }
function allDailyStatus_() { return rows_('dailyStatus').map(toDailyStatus_); }
function allHandoffs_() { return rows_('handoffs').map(toHandoff_); }
function allTemplates_() { return rows_('templates').map(toTemplate_); }
function allGoals_() { return rows_('goals').map(toGoal_); }

/** "9:05" → "09:05"(ソート用) */
function timeKey_(t) {
  return ('00000' + t).slice(-5);
}

// ---------------------------------------------------------------- API(クライアントから google.script.run で呼び出し)

/** 起動時データ: マスタ+本日のチェックイン */
function apiGetBootstrap_() {
  ensureSchema_();
  var me = CURRENT_STAFF_;
  return {
    apiVersion: 8,
    capabilities: ['checkout', 'cognitive', 'cognitiveMetrics', 'assessments', 'batchExercise', 'batchAssessment', 'communicationBook', 'staffLogin', 'userPhotos', 'cognitiveMenu', 'careDashboard', 'handoffs', 'templates', 'goalProgress', 'monthlyIndividual', 'exerciseSlots4', 'notebookEntries', 'notebookBatchPrint', 'exerciseMaster', 'gripSides', 'vitalsAll', 'cancelCheckin', 'dayResults', 'cognitiveSet', 'assessmentEdit'],
    // 起動時の往復を1回にするため、ログイン中の職員情報も一緒に返す(apiGetSession を別に呼ばない)
    me: me ? { id: me.id, name: me.name, role: me.role, jobTitle: me.jobTitle } : null,
    users: allUsers_(),
    exercises: allExercises_(),
    cognitiveMenu: allCognitiveMenu_(),
    templates: allTemplates_().filter(function (t) { return t.active; }),
    notebookPhrases: usedNotebookPhrases_(), // 「使う」にした連絡帳の文例(2026-11-17)
    today: todayStr_(),
    staff: currentStaffName_() || '職員',
    role: CURRENT_STAFF_ ? CURRENT_STAFF_.role : 'staff',
    todayCheckins: apiGetTodayCheckins_(),
  };
}

function apiGetTodayCheckins_() {
  var today = todayStr_();
  return checkinsOn_(today)
    .sort(function (a, b) { return timeKey_(b.time) < timeKey_(a.time) ? -1 : 1; });
}

/**
 * チェックイン登録。既存なら既存レコードを返す。
 * dayPart('午前' / '午後')は、振替などで登録の区分がない日に受付で選んだ部(2026-11-17)。省略・空なら保存しない
 */
function apiCheckin_(userId, dayPart) {
  var target = allUsers_().filter(function (u) { return u.id === userId; })[0];
  if (!target) throw new Error('利用者が見つかりません。');
  if (target.status === '利用終了') throw new Error(target.name + ' さんは利用終了になっています。受付するときは、管理画面の利用者の編集で「利用中」に戻してください。');
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var today = todayStr_();
    var allCheckins = checkinsOn_(today);
    var existing = allCheckins.filter(function (c) {
      return c.date === today && c.userId === userId;
    });
    if (existing.length) {
      var current = allCheckins.filter(function (c) { return c.date === today; })
        .sort(function (a, b) { return timeKey_(b.time) < timeKey_(a.time) ? -1 : 1; });
      return { record: existing[0], already: true, todayCheckins: current };
    }
    var part = normalizeDayPart_(dayPart);
    var rec = {
      id: newId_(), date: today, time: nowTime_(), userId: userId,
      checkoutTime: '', transport: '', dayPart: part,
    };
    var row = [rec.id, rec.date, rec.time, rec.userId, '', '', currentStaffName_()];
    var partWarning = '';
    if (part) {
      // H列が別の用途で使われていて部を残せないときも、受付そのものは止めない(2026-11-17 点検の指摘)
      try {
        ensureTrailingHeader_(sheet_('checkins'), 'checkins');
        row.push(part);
      } catch (e) {
        partWarning = '受付しましたが、午前・午後の部は保存できませんでした(' + ((e && e.message) || e) + ')';
        part = '';
        rec.dayPart = '';
      }
    }
    appendRowNoLock_('checkins', row);
    var todayCheckins = allCheckins.filter(function (c) { return c.date === today; });
    todayCheckins.push(rec);
    todayCheckins.sort(function (a, b) { return timeKey_(b.time) < timeKey_(a.time) ? -1 : 1; });
    var out = { record: rec, already: false, todayCheckins: todayCheckins };
    if (partWarning) out.warning = partWarning;
    return out;
  } finally {
    lock.releaseLock();
  }
}

/**
 * 本日の受付の午前の部・午後の部を選び直す(2026-11-17 振替の方)。dayPart が空なら選んだ部を消し、受付の時刻で分ける。
 * 返すのは本日の受付の一覧(受付画面・記録メニューをそのまま描き直せる)
 */
function apiSetCheckinDayPart_(userId, dayPart) {
  var part = normalizeDayPart_(dayPart);
  if (String(dayPart || '') && !part) throw new Error('午前の部か午後の部を選んでください。');
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var today = todayStr_();
    var rec = null;
    checkinsOn_(today).forEach(function (c) { if (c.userId === userId && !rec) rec = c; });
    if (!rec) throw new Error('本日の受付がありません。先に受付してください。');
    var sh = sheet_('checkins');
    var row = findRowById_(sh, rec.id);
    if (row < 0) throw new Error('受付の記録が見つかりません。');
    ensureTrailingHeader_(sh, 'checkins');
    sh.getRange(row, CHECKIN_DAY_PART_COL).setNumberFormat('@').setValue(part);
    invalidateRequestRows_('checkins');
    return { record: { id: rec.id, userId: userId, dayPart: part }, todayCheckins: apiGetTodayCheckins_() };
  } finally {
    lock.releaseLock();
  }
}

/** 帰苑時刻と送迎区分を登録する。 */
function apiCheckout_(userId, transport) {
  var allowed = ['施設送迎', 'ご家族送迎', 'その他'];
  if (allowed.indexOf(String(transport)) < 0) throw new Error('送迎区分を選択してください。');
  // 受付の取り消しと同時に押されても、取り消した受付に帰苑を書かないよう、ロックの中で読み直す(2026-11-25 点検の指摘)
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    invalidateRequestRows_('checkins');
    invalidateRequestRows_('voids');
    var today = todayStr_();
    var rec = null;
    checkinsOn_(today).forEach(function (c) {
      if (c.userId === userId) rec = c;
    });
    if (!rec) {
      if (checkinCancelledToday_(userId, today)) throw new Error(CHECKIN_CANCELLED_MESSAGE_);
      throw new Error('本日の来苑記録がありません。');
    }
    var sh = sheet_('checkins');
    var row = findRowById_(sh, rec.id);
    if (row < 0) throw new Error('来苑記録が見つかりません。');
    var checkoutTime = nowTime_();
    sh.getRange(row, 5, 1, 2).setNumberFormat('@').setValues([[checkoutTime, String(transport)]]);
    invalidateRequestRows_('checkins');
    return { id: rec.id, checkoutTime: checkoutTime, transport: String(transport) };
  } finally {
    lock.releaseLock();
  }
}

/**
 * 本日の受付を取り消す(2026-11-25 現場要望「お休みの方を間違えて押して受付になったとき、あとから取り消したい」)。
 * 原山さんの決め(11/25): 本日分だけ・職員ならだれでも・その日の記録がある方は取り消さずに知らせる・取り消した日時と人を残す。
 * 元の受付は消さず、取消記録シートに(受付のID・日時・取り消した職員)を足す(apiVoidRecord と同じ残し方)。
 * 記録がある方は { cancelled: false, blockers: ['バイタル', ...] } を返す(取り消さない)。
 */
function apiCancelCheckin_(userId) {
  userId = String(userId || '');
  var target = allUsers_().filter(function (u) { return u.id === userId; })[0];
  if (!target) throw new Error('利用者が見つかりません。');
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    // ほかの端末の受付・記録・取り消しを待ってから読み直す(2台で同時に操作しても、記録のある方を取り消さない)
    ['checkins', 'voids', 'vitals', 'records', 'cognitive', 'assessments', 'dailyStatus'].forEach(invalidateRequestRows_);
    var today = todayStr_();
    var rec = null;
    checkinsOn_(today).forEach(function (c) { if (c.userId === userId && !rec) rec = c; });
    if (!rec) {
      return { cancelled: false, notFound: true, blockers: [], todayCheckins: apiGetTodayCheckins_() };
    }
    var blockers = checkinBlockers_(userId, today, rec);
    if (blockers.length) return { cancelled: false, blockers: blockers, todayCheckins: apiGetTodayCheckins_() };
    // 同じ方の本日の受付が2行あるとき(古い端末の二重受付など)は、どれも取り消す(1つ残ると受付済みのままになる)
    var stamp = editStamp_();
    checkinsOn_(today).filter(function (c) { return c.userId === userId; }).forEach(function (c) {
      voidRecordNoLock_('checkins', c.id, stamp);
    });
    return { cancelled: true, blockers: [], todayCheckins: apiGetTodayCheckins_() };
  } finally {
    lock.releaseLock();
  }
}

/** その日、この方の受付を取り消すと宙に浮く記録(帰苑・バイタル・運動・脳トレ・体力測定・連絡帳・連絡帳の印刷済み・入浴/食事)の名前 */
function checkinBlockers_(userId, date, checkin) {
  var out = [];
  function mine(list) { return list.some(function (x) { return x.userId === userId; }); }
  if (checkin && String(checkin.checkoutTime || '').trim()) out.push('帰苑');
  if (mine(vitalsOn_(date))) out.push('バイタル');
  if (mine(recordsOn_(date))) out.push('機能訓練');
  if (mine(cognitiveOn_(date))) out.push('脳トレ');
  if (mine(assessmentsOn_(date))) out.push('体力測定・評価');
  var entry = notebookEntry_(userId, date, false);
  var status = dailyStatusOn_(date).filter(function (st) { return st.userId === userId; });
  if (entry && (String(entry.comment || '').trim() || entry.hasPhoto)) out.push('連絡帳');
  if (status.some(function (st) { return st.notebookDone; })) out.push('連絡帳の印刷済み');
  if (status.some(function (st) { return st.bathed || st.mealDone; })) out.push('入浴・食事');
  return out;
}

/** 受付が取り消されているときの知らせ(画面はこの文で見分けて、そのまま職員に見せる) */
var CHECKIN_CANCELLED_MESSAGE_ = 'この方の本日の受付は取り消されています。記録は保存していません。来所された方なら、受付画面で受付し直してから記録してください。';

/**
 * 本日分の記録を保存する前に、この方の本日の受付が「取り消されて、生きている受付がない」なら断る
 * (2026-11-25 点検の指摘: 取り消しのあと、別の端末で開いたままの記録メニューから保存すると記録が宙に浮く)。
 * 受付がもともとない方(受付なしで記録する今までの使い方)・本日以外の日付の記録は今までどおり保存する。
 * ロックの中で呼ぶときは、ほかの端末の取り消しを待ったあとの状態で確かめる(受付と取消記録を読み直す)
 */
function assertCheckinNotCancelled_(userId, date) {
  var today = todayStr_();
  if (date && date !== today) return;
  invalidateRequestRows_('checkins');
  invalidateRequestRows_('voids');
  if (checkinCancelledToday_(userId, today)) throw new Error(CHECKIN_CANCELLED_MESSAGE_);
}

/** この方の本日の受付が、あったのにすべて取り消されているか */
function checkinCancelledToday_(userId, today) {
  var mine = rowsOnDate_('checkins', today).map(toCheckin_).filter(function (c) { return c.userId === userId; });
  if (!mine.length) return false;
  var voided = voidedIds_();
  return !mine.some(function (c) { return !voided[c.id]; });
}

/**
 * 実績確認(2026-11-25 現場要望「日付を選ぶと、その日のご利用者様が一覧で出る」)。読むだけ。職員みんなが使える。
 * その日に受付した方(取り消した受付は出さない)と、その日の記録の有無を返す。来所予定で受付のない方(お休み)は出さない(原山さんの決め)。
 * 選べるのは今日まで(明日より先はエラー)。
 */
function apiGetDayResults_(date) {
  date = String(date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(new Date(date + 'T00:00:00').getTime())) throw new Error('日付の形が違います。');
  var today = todayStr_();
  if (date > today) throw new Error('明日より先の日付は選べません。');
  var users = {};
  allUsers_().forEach(function (u) { users[u.id] = u; });
  var vitals = vitalsOn_(date);
  var records = recordsOn_(date);
  var cognitive = cognitiveOn_(date);
  var assessments = assessmentsOn_(date);
  var statusMap = {};
  dailyStatusOn_(date).forEach(function (st) { statusMap[st.userId] = st; });
  var seen = {};
  var checkins = checkinsOn_(date).filter(function (c) {
    if (!users[c.userId] || seen[c.userId]) return false; // 同じ方の二重の受付は1行に
    seen[c.userId] = true;
    return true;
  });
  var notebooks = checkins.length ? notebookEntries_(date, checkins.map(function (c) { return c.userId; }), false) : {};
  function mine(list, userId) { return list.filter(function (x) { return x.userId === userId; }); }
  var rows = checkins.map(function (c) {
    var exIds = {};
    mine(records, c.userId).forEach(function (r) { exIds[r.exerciseId] = true; });
    var st = statusMap[c.userId] || {};
    var nb = notebooks[c.userId];
    return {
      userId: c.userId,
      checkin: { id: c.id, time: c.time, checkoutTime: c.checkoutTime, transport: c.transport, dayPart: c.dayPart || '' },
      vitalCount: mine(vitals, c.userId).length,
      exerciseCount: Object.keys(exIds).length,
      cognitiveCount: mine(cognitive, c.userId).length,
      assessmentCount: mine(assessments, c.userId).length,
      notebookDone: !!st.notebookDone,
      notebookSaved: !!(nb && (String(nb.comment || '').trim() || nb.hasPhoto)),
    };
  }).sort(function (a, b) { return timeKey_(a.checkin.time) < timeKey_(b.checkin.time) ? -1 : timeKey_(a.checkin.time) > timeKey_(b.checkin.time) ? 1 : 0; });
  return { date: date, today: today, rows: rows };
}

/** 受付画面のポーリング用: 日付跨ぎ検知と他端末のチェックイン反映 */
function apiRefreshToday_() {
  return { today: todayStr_(), todayCheckins: apiGetTodayCheckins_() };
}

/** 利用者一覧用: 本日アラートのある利用者IDマップ */
function apiGetTodayAlerts_() {
  var today = todayStr_();
  var map = {};
  vitalsOn_(today).forEach(function (v) {
    if (v.flagged) map[v.userId] = true;
  });
  return map;
}

/** 利用者詳細画面用: 必要データを1往復でまとめて返す */
function apiGetUserDetail_(userId) {
  var today = todayStr_();
  var checkins = allCheckins_().filter(function (c) { return c.userId === userId; });
  var vitals = allVitals_()
    .filter(function (v) { return v.userId === userId; })
    .sort(function (a, b) {
      return (a.date + timeKey_(a.time)) < (b.date + timeKey_(b.time)) ? -1 : 1;
    });
  var records = allRecords_().filter(function (e) { return e.userId === userId; });
  var cognitive = allCognitive_()
    .filter(function (e) { return e.userId === userId; })
    .sort(function (a, b) { return (a.date + timeKey_(a.time)) < (b.date + timeKey_(b.time)) ? -1 : 1; });
  var assessments = allAssessments_()
    .filter(function (e) { return e.userId === userId; })
    .sort(function (a, b) { return a.date < b.date ? -1 : 1; });

  var todayCheckin = null;
  checkins.forEach(function (c) { if (c.date === today && !todayCheckin) todayCheckin = c; });
  var todayVitals = vitals.filter(function (v) { return v.date === today; });

  // 直近5来所日の訓練サマリー(降順)
  var dates = {};
  checkins.forEach(function (c) { dates[c.date] = c.time; });
  var recentDays = Object.keys(dates).sort().reverse().slice(0, 5).map(function (date) {
    var dayEx = records
      .filter(function (e) { return e.date === date; })
      .sort(exerciseOrder_);
    return {
      date: date,
      time: dates[date],
      exercises: dayEx,
      note: dayEx.map(function (e) { return e.note; }).filter(String).join(' '),
    };
  });

  return {
    todayCheckin: todayCheckin,
    todayVital: todayVitals.length ? todayVitals[todayVitals.length - 1] : null,
    todayExercises: records
      .filter(function (e) { return e.date === today; })
      .sort(exerciseOrder_),
    vitalsAll: vitals,
    recentDays: recentDays,
    alertHistory: vitals.filter(function (v) { return v.flagged; }).reverse().slice(0, 10),
    // 数値の経時変化グラフ用に、直近60件まで返す。
    cognitiveRecords: cognitive.reverse().slice(0, 60),
    assessments: assessments.reverse().slice(0, 60),
    goals: allGoals_().filter(function (g) { return g.userId === userId; }).reverse(),
    handoffs: allHandoffs_().filter(function (h) { return h.userId === userId && h.status === 'open'; })
      .sort(function (a, b) { return a.targetDate < b.targetDate ? -1 : 1; }),
  };
}

// ---------------------------------------------------------------- 管理者専用(利用者マスタCRUD)

/**
 * 管理者PIN検証。スクリプトプロパティ ADMIN_PIN に設定した値と照合する。
 * 未設定の間は誰でも通る(画面に設定を促す警告を表示)。
 */
// ================================================================ 職員ログイン
//
// 職員マスタに登録した職員が、自分の名前を選んで PIN でログインする。
// ログインすると署名付きセッション(有効12時間)が発行され、以降のAPIは
// このセッションを必須とする。権限は 'admin'(管理者)と 'staff'(現場職員)。
//   - staff: 受付・記録・利用者情報の閲覧のみ
//   - admin: 上記に加えて管理画面(利用者管理・職員管理・帳票など)

/** 現在のリクエストでログイン中の職員(記録者の記名に使う) */
var CURRENT_STAFF_ = null;

var SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 1勤務分

/** セッション署名用の秘密鍵。無ければ自動生成して保存する */
function sessionSecret_() {
  var secret = scriptProp_('SESSION_SECRET');
  if (!secret) {
    secret = Utilities.getUuid() + Utilities.getUuid();
    setScriptProp_('SESSION_SECRET', secret);
  }
  return secret;
}

function toHex_(bytes) {
  return bytes.map(function (b) {
    return ('0' + (b & 0xff).toString(16)).slice(-2);
  }).join('');
}

/** PIN用のペッパー。セッション署名鍵とは分離し、片方の漏洩が他方に波及しないようにする */
function pinPepper_() {
  var props = PropertiesService.getScriptProperties();
  var pepper = props.getProperty('PIN_PEPPER');
  if (!pepper) {
    pepper = Utilities.getUuid() + Utilities.getUuid();
    props.setProperty('PIN_PEPPER', pepper);
  }
  return pepper;
}

/** PINはソルト+ペッパー付きでハッシュ化して保存する(シートに平文を残さない) */
function hashPin_(staffId, pin, salt) {
  var raw = String(staffId) + ':' + String(salt || '') + ':' + String(pin) + ':' + pinPepper_();
  return toHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw, Utilities.Charset.UTF_8));
}

/** よくある推測されやすいPINを拒否する */
function isWeakPin_(pin) {
  var t = String(pin);
  if (/^(\d)\1*$/.test(t)) return true;                 // 0000, 111111
  if ('0123456789012'.indexOf(t) >= 0) return true;      // 1234, 456789
  if ('9876543210987'.indexOf(t) >= 0) return true;      // 4321
  return false;
}

function signSession_(payload) {
  return toHex_(Utilities.computeHmacSha256Signature(payload, sessionSecret_()));
}

function makeSession_(staff) {
  var payload = staff.id + '.' + staff.sessionEpoch + '.' + (Date.now() + SESSION_TTL_MS);
  return payload + '.' + signSession_(payload);
}

/** セッション検証。改ざん・期限切れは例外 */
function verifySession_(session) {
  var text = String(session || '');
  var idx = text.lastIndexOf('.');
  if (idx < 0) throw new Error('ログインが必要です');
  var payload = text.slice(0, idx);
  var sig = text.slice(idx + 1);
  if (sig !== signSession_(payload)) throw new Error('ログインが必要です');
  var parts = payload.split('.');
  if (parts.length !== 3) throw new Error('ログインが必要です');
  if (Number(parts[2]) < Date.now()) throw new Error('ログインの有効期限が切れました。もう一度ログインしてください');
  var staff = null;
  allStaff_().forEach(function (s) { if (s.id === parts[0]) staff = s; });
  if (!staff || !staff.active) throw new Error('この職員アカウントは利用できません');
  // PIN変更・強制ログアウト後の古いセッションを無効化する
  if (String(staff.sessionEpoch) !== parts[1]) {
    throw new Error('ログインの有効期限が切れました。もう一度ログインしてください');
  }
  // 権限はシートの現在値を正とする(降格が即時反映される)
  return staff;
}

function toStaff_(r) {
  return {
    id: String(r[0]), name: String(r[1]), kana: String(r[2] || ''),
    jobTitle: String(r[3] || ''), role: String(r[4] || 'staff') === 'admin' ? 'admin' : 'staff',
    pinHash: String(r[5] || ''), active: String(r[6] || 'true') !== 'false',
    pinSalt: String(r[7] || ''), sessionEpoch: String(r[8] || '1'),
  };
}

/**
 * 職員一覧。API のたびにログイン確認で職員シートを読んでいたため、60秒だけキャッシュする。
 * アプリから職員を変更したときは invalidateRequestRows_('staff') で消す。シートを直接直した場合は最長60秒で反映。
 */
var STAFF_CACHE_KEY_ = 'staff-v1';
function allStaff_() {
  if (REQUEST_ROWS_.staff) return REQUEST_ROWS_.staff.map(toStaff_);
  var cache = CacheService.getScriptCache();
  var saved = cache.get(STAFF_CACHE_KEY_);
  if (saved) {
    try { return JSON.parse(saved); } catch (e) {}
  }
  var list = rows_('staff').map(toStaff_);
  var json = JSON.stringify(list);
  if (json.length < 90000) cache.put(STAFF_CACHE_KEY_, json, 60);
  return list;
}

function currentStaffName_() {
  return CURRENT_STAFF_ ? CURRENT_STAFF_.name : '';
}

/**
 * ログイン画面用の職員一覧。
 * 未認証で呼べるため、氏名と職種のみ返し、権限は伏せる(総当たり対象の特定を防ぐ)。
 */
function apiGetStaffList_() {
  var list = allStaff_().filter(function (s) { return s.active && s.pinHash; }).map(function (s) {
    return { id: s.id, name: s.name, kana: s.kana, jobTitle: s.jobTitle };
  });
  return { staff: list, needsSetup: !list.length };
}

/**
 * 初回のみ: 管理者アカウントを作成する。
 * setup() から呼ばれる。未認証APIからは呼ばない(勝手に管理者を作られないため)。
 * PINはランダム発行し、実行ログに一度だけ表示する。
 */
function seedFirstAdmin_() {
  if (rows_('staff').length) return null;
  var pin = String(Math.floor(100000 + Math.random() * 900000)); // 6桁
  var id = 's' + Date.now().toString(36);
  var salt = Utilities.getUuid();
  appendRowNoLock_('staff', [id, '管理者', 'かんりしゃ', '管理者', 'admin', hashPin_(id, pin, salt), 'true', salt, '1']);
  invalidateRequestRows_('staff');
  Logger.log('管理者アカウントを作成しました。氏名「管理者」/ 初期PIN: ' + pin +
    '(ログイン後に「職員管理」で氏名とPINを変更してください)');
  return pin;
}

/**
 * ログイン。PINの連続失敗はスクリプトプロパティへ永続記録し、
 * ロック配下で読み書きするため並列リクエストによる総当たりを防ぐ。
 */
function apiLogin_(staffId, pin) {
  var result = apiLoginCore_(staffId, pin);
  // ログイン直後の初期データも同じ応答で返し、通信の往復を1回減らす(読み込み待ちの短縮)。
  // 共有ロックの外で読むので、他の職員の保存を待たせない
  try {
    result.bootstrap = apiGetBootstrap_();
  } catch (e) {
    result.bootstrap = null; // 失敗しても画面側が従来どおり apiGetBootstrap を呼び直す
  }
  return result;
}

function apiLoginCore_(staffId, pin) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var props = PropertiesService.getScriptProperties();
    var key = 'login-fail-' + String(staffId).replace(/[^\w-]/g, '').slice(0, 40);
    var state = {};
    try { state = JSON.parse(props.getProperty(key) || '{}'); } catch (e) { state = {}; }
    if (state.lockedUntil && Number(state.lockedUntil) > Date.now()) {
      var mins = Math.ceil((Number(state.lockedUntil) - Date.now()) / 60000);
      throw new Error('PINの入力を続けて間違えました。約' + mins + '分後にもう一度お試しください');
    }

    var staff = null;
    allStaff_().forEach(function (x) { if (x.id === String(staffId)) staff = x; });
    var ok = !!(staff && staff.active && staff.pinHash &&
      staff.pinHash === hashPin_(staff.id, pin, staff.pinSalt));
    if (!ok) {
      var fails = Number(state.count || 0) + 1;
      // 5回失敗で15分、以降は失敗のたびに待ち時間を倍にする
      var next = { count: fails };
      if (fails >= 5) next.lockedUntil = Date.now() + Math.min(15 * 60000 * Math.pow(2, fails - 5), 6 * 3600000);
      props.setProperty(key, JSON.stringify(next));
      throw new Error(staff && staff.active ? 'PINが正しくありません' : 'この職員アカウントは利用できません');
    }
    props.deleteProperty(key);
    CURRENT_STAFF_ = staff; // 直後の初期データ取得(apiGetBootstrap_)で記録者名・権限に使う
    return {
      session: makeSession_(staff),
      staff: { id: staff.id, name: staff.name, role: staff.role, jobTitle: staff.jobTitle },
    };
  } finally {
    lock.releaseLock();
  }
}

/** ログイン中の職員情報(セッション復元時の確認用) */
function apiGetSession_() {
  var s = CURRENT_STAFF_;
  return { staff: { id: s.id, name: s.name, role: s.role, jobTitle: s.jobTitle } };
}

/** 職員の登録・更新(管理者のみ)。pin が空なら既存PINを維持 */
function apiAdminSaveStaff_(payload) {
  var name = String(payload.name || '').trim();
  if (!name) throw new Error('氏名を入力してください');
  var role = payload.role === 'admin' ? 'admin' : 'staff';
  var pin = String(payload.pin || '').trim();
  if (pin && !/^\d{4,8}$/.test(pin)) throw new Error('PINは4〜8桁の数字で入力してください');
  if (pin && isWeakPin_(pin)) throw new Error('推測されやすいPIN(1234や0000など)は使えません');

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sh = sheet_('staff');
    var id = String(payload.id || '').trim();
    var existing = null;
    allStaff_().forEach(function (s) { if (s.id === id) existing = s; });
    if (id && !existing) throw new Error('対象の職員が見つかりません');
    if (!id) {
      id = 's' + Date.now().toString(36);
      if (!pin) throw new Error('新規登録にはPINが必要です');
    }
    // 管理者が誰もいなくなる変更は拒否する(締め出し防止)
    if (existing && existing.role === 'admin' && role !== 'admin' && adminCount_() <= 1) {
      throw new Error('管理者が0人になるため権限を変更できません');
    }
    // PINを変更したらセッション世代を進め、古い端末のログインを無効化する
    var salt = pin ? Utilities.getUuid() : (existing ? existing.pinSalt : Utilities.getUuid());
    var epoch = existing ? Number(existing.sessionEpoch || 1) : 1;
    if (pin && existing) epoch += 1;
    var row = [
      id, name, String(payload.kana || '').trim(), String(payload.jobTitle || '').trim(), role,
      pin ? hashPin_(id, pin, salt) : (existing ? existing.pinHash : ''),
      payload.active === false ? 'false' : 'true',
      salt, String(epoch),
    ];
    if (existing) {
      var idx = findRowIndexById_(sh, id);
      if (idx < 0) throw new Error('対象の職員が見つかりません');
      sh.getRange(idx, 1, 1, row.length).setNumberFormat('@').setValues([row.map(String)]);
    } else {
      appendRowNoLock_('staff', row);
    }
    invalidateRequestRows_('staff');
    return { staff: publicStaffList_() };
  } finally {
    lock.releaseLock();
  }
}

/** 職員の削除(管理者のみ)。最後の管理者は削除できない */
function apiAdminDeleteStaff_(staffId) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var target = null;
    allStaff_().forEach(function (s) { if (s.id === String(staffId)) target = s; });
    if (!target) throw new Error('対象の職員が見つかりません');
    if (target.role === 'admin' && adminCount_() <= 1) throw new Error('最後の管理者は削除できません');
    if (CURRENT_STAFF_ && CURRENT_STAFF_.id === target.id) throw new Error('ログイン中の自分は削除できません');
    var sh = sheet_('staff');
    var idx = findRowIndexById_(sh, target.id);
    if (idx < 0) throw new Error('対象の職員が見つかりません');
    sh.deleteRow(idx);
    invalidateRequestRows_('staff');
    return { staff: publicStaffList_() };
  } finally {
    lock.releaseLock();
  }
}

function adminCount_() {
  return allStaff_().filter(function (s) { return s.role === 'admin' && s.active; }).length;
}

function publicStaffList_() {
  return allStaff_().map(function (s) {
    return {
      id: s.id, name: s.name, kana: s.kana, jobTitle: s.jobTitle,
      role: s.role, active: s.active, hasPin: !!s.pinHash,
    };
  });
}

/** 管理者向け: 職員一覧(権限・PIN設定状況つき) */
function apiAdminGetStaff_() {
  return { staff: publicStaffList_() };
}

/** 汎用: 1列目のIDで行番号(1始まり)を探す */
function findRowIndexById_(sh, id) {
  var last = sh.getLastRow();
  if (last < 2) return -1;
  var ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(id)) return i + 2;
  }
  return -1;
}

function adminPin_() {
  return PropertiesService.getScriptProperties().getProperty('ADMIN_PIN') || '';
}

/** 端末ペアリング用PINが十分に強いか(8桁以上・単一文字や連番でない) */
function isStrongAdminPin_(pin) {
  var v = String(pin || '');
  if (v.length < 8) return false;
  if (/^(.)\1+$/.test(v)) return false;
  if ('01234567890'.indexOf(v) >= 0 || '09876543210'.indexOf(v) >= 0) return false;
  return true;
}

function randomDigits_(n) {
  var out = '';
  for (var i = 0; i < n; i++) out += Math.floor(Math.random() * 10);
  if (!isStrongAdminPin_(out)) return randomDigits_(n);
  return out;
}

/**
 * 端末ペアリング用のPIN照合。
 * 管理者アカウントのPIN、またはスクリプトプロパティ ADMIN_PIN と一致した場合のみ通す。
 * どちらも設定が無い場合は「素通り」させず必ず拒否する。
 */
function requireAdmin_(pin) {
  var candidate = String(pin || '');
  var matched = false;
  allStaff_().forEach(function (s) {
    if (s.role === 'admin' && s.active && s.pinHash &&
        s.pinHash === hashPin_(s.id, candidate, s.pinSalt)) matched = true;
  });
  var stored = adminPin_();
  if (!matched && stored && candidate === stored) matched = true;
  if (!matched) throw new Error('管理者PINが正しくありません');
}

function apiVerifyAdmin_(pin) {
  requireAdmin_(pin);
  return { ok: true, pinConfigured: !!adminPin_() };
}

/** 新しい端末を管理者PINでペアリングし、共有トークンを端末内へ渡す。 */
function apiPairDevice_(pin) {
  var props = PropertiesService.getScriptProperties();
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var state = JSON.parse(props.getProperty('PAIR_LOCKOUT') || '{}');
    var now = Date.now();
    if (state.until && now < state.until) {
      throw new Error('認証試行が多すぎます。しばらくしてからお試しください。');
    }
    try {
      requireAdmin_(pin);
    } catch (err) {
      var fails = Number(state.fails || 0) + 1;
      var next = { fails: fails };
      // 5回失敗で15分ロック。以降は失敗のたびに待ち時間を倍にする
      if (fails >= 5) next.until = now + Math.min(15 * 60 * 1000 * Math.pow(2, fails - 5), 6 * 60 * 60 * 1000);
      props.setProperty('PAIR_LOCKOUT', JSON.stringify(next));
      throw err;
    }
    var token = props.getProperty('API_TOKEN') || '';
    if (!token) throw new Error('API_TOKENが未設定です。管理者へ連絡してください。');
    props.deleteProperty('PAIR_LOCKOUT');
    return { token: token };
  } finally {
    lock.releaseLock();
  }
}

/** 利用者の新規登録・更新(管理者のみ)。u.id が空なら新規 */
function apiAdminSaveUser_(u) {
  var name = String(u.name || '').trim();
  if (!name) throw new Error('氏名を入力してください');
  var photo = normalizePhoto_(u.photo); // null=変更なし / ''=削除 / dataURL=更新

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sh = sheet_('users');
    var id = String(u.id || '').trim();
    var idx = -1, before = null;
    if (id) {
      idx = findUserRowIndex_(sh, id);
      if (idx < 0) throw new Error('対象の利用者が見つかりません');
      before = sh.getRange(idx, 13, 1, USER_EXTRA_FIELDS.length).getValues()[0];
    }
    var extra = userExtraRow_(u, before);
    // 生年月日があれば年齢はそこから計算する(年齢の欄は空でもよい)
    var birthAge = ageFromBirth_(extra[1], todayStr_());
    var age = birthAge !== null ? birthAge : (String(u.age == null ? '' : u.age).trim() === '' ? NaN : Number(u.age));
    if (!isFinite(age) || age < 0 || age > 130) throw new Error(extra[1] ? '生年月日が正しくありません' : '年齢が正しくありません');
    // 予定種目(6列目)は個人別設定を廃止したため常に空欄で保存する
    var row = [
      '', name, String(age), String(u.careLevel || ''), String(u.scheduleLabel || ''),
      '', '', String(u.kana || '').trim(),
      safeText_(u.goal, 500), safeText_(u.medicalHistory, 500), safeText_(u.precautions, 500),
      '',
    ].concat(extra);
    if (id) {
      row[0] = id;
      row[6] = 'GSU:' + id;
      row[11] = photo === null ? String(sh.getRange(idx, 12).getValue() || '') : photo;
      sh.getRange(idx, 1, 1, row.length).setNumberFormat('@').setValues([row.map(String)]);
      invalidateRequestRows_('users');
      CacheService.getScriptCache().remove('master-v4-users');
    } else {
      id = 'u' + Date.now().toString(36);
      row[0] = id;
      row[6] = 'GSU:' + id;
      row[11] = photo === null ? '' : photo;
      appendRowNoLock_('users', row);
    }
    return { users: allUsers_(), savedId: id };
  } finally {
    lock.releaseLock();
  }
}

/**
 * 顔写真の検証。端末側で320px四方程度のJPEGに縮小してから送られてくる。
 * スプレッドシートのセル上限(5万文字)に収まるサイズのみ受け付ける。
 */
function normalizePhoto_(v) {
  if (v === null || v === undefined) return null;
  var s = String(v);
  if (s === '') return '';
  if (!/^data:image\/jpeg;base64,[A-Za-z0-9+\/=]+$/.test(s)) throw new Error('写真データの形式が正しくありません');
  if (s.length > 45000) throw new Error('写真データが大きすぎます。別の写真でお試しください');
  return s;
}

/** 顔写真の一覧(利用者ID → dataURL)。登録がある利用者のみ返す */
function apiGetUserPhotos_() {
  var map = {};
  rows_('users').forEach(function (r) {
    var p = String(r[11] || '');
    if (p) map[String(r[0])] = p;
  });
  return map;
}

/**
 * 利用者の一括取り込み(管理者のみ・2026-11-09 原山さん「ワイズマンから抽出して運用開始」)。
 * 画面でワイズマン等の一覧ファイルを読み取り、確認した行だけが届く。氏名・年齢は必須。
 * 同じ氏名(空白を除く)の利用者がすでにいれば登録しない(二重登録を防ぐ。直すときは1人ずつ編集)。
 */
// 「申請中」は 2026-11-22 現場要望「利用者管理画面の介護度に申請中を」で追加(画面の CARE_LEVELS と同じ並び)
var IMPORT_CARE_LEVELS = ['事業対象者', '要支援1', '要支援2', '要介護1', '要介護2', '要介護3', '要介護4', '要介護5', '申請中'];
var IMPORT_WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];
function apiAdminImportUsers_(list) {
  if (!Array.isArray(list) || !list.length) throw new Error('取り込む利用者がいません');
  if (list.length > 300) throw new Error('一度に取り込めるのは300名までです');
  function nameKey(v) { return String(v || '').replace(/[\s　]/g, ''); }
  var rows = list.map(function (u, i) {
    var name = String((u && u.name) || '').replace(/[\s　]+/g, ' ').trim();
    if (!name || name.length > 60) throw new Error((i + 1) + '行目: 氏名が正しくありません');
    var extra;
    try { extra = userExtraRow_(u); } catch (e) { throw new Error((i + 1) + '行目(' + name + '): ' + e.message); }
    var birthAge = ageFromBirth_(extra[1], todayStr_());
    var age = birthAge !== null ? birthAge : Number(u.age);
    if (birthAge === null && (String(u.age == null ? '' : u.age) === '' || !isFinite(age) || age !== Math.floor(age) || age < 0 || age > 130)) throw new Error((i + 1) + '行目(' + name + '): 年齢が正しくありません');
    var care = String(u.careLevel || '');
    if (care && IMPORT_CARE_LEVELS.indexOf(care) < 0) throw new Error((i + 1) + '行目(' + name + '): 介護度が正しくありません');
    var days = String(u.scheduleLabel || '').split('/').filter(function (d) { return IMPORT_WEEKDAYS.indexOf(d) >= 0; });
    return { name: name, kana: safeText_(String(u.kana || '').replace(/[\s　]+/g, ' '), 60), age: String(age), careLevel: care, scheduleLabel: days.join('/'), medicalHistory: safeText_(u.medicalHistory, 500), extra: extra };
  });
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var existing = {};
    rows_('users').forEach(function (r) { existing[nameKey(r[1])] = true; });
    var added = [], skipped = [], out = [];
    var base = Date.now().toString(36);
    rows.forEach(function (u, i) {
      var key = nameKey(u.name);
      if (existing[key]) { skipped.push(u.name); return; }
      existing[key] = true;
      var id = 'u' + base + i.toString(36);
      out.push([id, safeText_(u.name, 60), u.age, u.careLevel, u.scheduleLabel, '', 'GSU:' + id, u.kana, '', u.medicalHistory, '', ''].concat(u.extra));
      added.push(u.name);
    });
    appendRowsNoLock_('users', out);
    return { users: allUsers_(), added: added.length, skipped: skipped };
  } finally {
    lock.releaseLock();
  }
}

/** 利用者の削除(管理者のみ)。過去の記録は残る */
function apiAdminDeleteUser_(userId) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sh = sheet_('users');
    var idx = findUserRowIndex_(sh, userId);
    if (idx < 0) throw new Error('対象の利用者が見つかりません');
    sh.deleteRow(idx);
    invalidateRequestRows_('users');
    CacheService.getScriptCache().remove('master-v4-users');
    return { users: allUsers_() };
  } finally {
    lock.releaseLock();
  }
}

/** 利用者マスタからID一致行(1始まりの行番号)を探す */
function findUserRowIndex_(sh, id) {
  var last = sh.getLastRow();
  if (last < 2) return -1;
  var ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(id)) return i + 2;
  }
  return -1;
}

function findRowById_(sh, id) {
  var last = sh.getLastRow();
  if (last < 2) return -1;
  var ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(id)) return i + 2;
  }
  return -1;
}

function safeText_(value, max) {
  var text = String(value || '').trim();
  if (text.length > max) throw new Error(max + '文字以内で入力してください。');
  if (/^[=+\-@]/.test(text)) text = "'" + text;
  return text;
}

/** 記録の取り消し(論理削除)。 */
function apiVoidRecord_(kind, recordId) {
  if (['checkins', 'vitals', 'records', 'cognitive', 'assessments'].indexOf(kind) < 0) {
    throw new Error('取り消せない種別です: ' + kind);
  }
  appendRow_('voids', [String(recordId), SHEETS[kind],
    Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd H:mm:ss'),
    currentStaffName_()]);
  return { ok: true };
}

/** バイタル入力用コンテキスト: 前回値(本日より前の最新) */
function apiGetVitalContext_(userId) {
  var today = todayStr_();
  var mine = allVitals_().filter(function (v) { return v.userId === userId; });
  var prev = mine
    .filter(function (v) { return v.date < today; })
    .sort(function (a, b) {
      var ka = a.date + timeKey_(a.time);
      var kb = b.date + timeKey_(b.time);
      return ka < kb ? -1 : 1;
    });
  var last = prev.length ? prev[prev.length - 1] : null;
  // 前回が体温なしの再測定だったときは、体温だけその前の測定から引き継ぐ(前回比の警告・表示用)
  if (last && last.temp == null) {
    var withTemp = prev.filter(function (v) { return v.temp != null; });
    last = JSON.parse(JSON.stringify(last));
    last.temp = withTemp.length ? withTemp[withTemp.length - 1].temp : null;
  }
  // 本日すでに測った回数。1回以上あれば、今回(2回目以降)は体温を省略できる
  var todayCount = mine.filter(function (v) { return v.date === today; }).length;
  return { prev: last, todayCount: todayCount };
}

/**
 * バイタル保存。アラート判定はサーバー側で行い、該当時もフラグ付きで保存する。
 * payload: {userId, systolic, diastolic, pulse, temp, spo2, weight, conditionNote}
 */
function apiSaveVitals_(payload) {
  var ctx = payload && allUsers_().some(function (u) { return u.id === payload.userId; })
    ? apiGetVitalContext_(payload.userId) : { prev: null, todayCount: 0 };
  // 2回目以降の測定(本日すでに1回以上ある)は体温を省略できる(2026-11-04 現場要望)
  validateVitalPayload_(payload, ctx.todayCount > 0);
  var prev = ctx.prev;
  var alerts = evaluateVitalAlerts_(payload, prev);
  // SpO2・体重は任意項目。未入力は 0 ではなく空(null)として保存する
  var rec = {
    id: newId_(), date: todayStr_(), time: nowTime_(), userId: payload.userId,
    systolic: Number(payload.systolic) || 0, diastolic: Number(payload.diastolic) || 0,
    pulse: Number(payload.pulse) || 0, temp: payload.temp == null || String(payload.temp) === '' ? null : Number(payload.temp),
    spo2: String(payload.spo2) === '' ? null : Number(payload.spo2),
    weight: String(payload.weight) === '' ? null : Number(payload.weight),
    flagged: alerts.length > 0, alerts: alerts,
    conditionNote: safeText_(payload.conditionNote, 300),
  };
  assertCheckinNotCancelled_(rec.userId, rec.date);
  appendRow_('vitals', [
    rec.id, rec.date, rec.time, rec.userId,
    rec.systolic, rec.diastolic, rec.pulse, rec.temp === null ? '' : rec.temp,
    rec.spo2 === null ? '' : rec.spo2, rec.weight === null ? '' : rec.weight,
    rec.flagged, rec.alerts.join(' / '), rec.conditionNote, currentStaffName_(),
  ]);
  return rec;
}

function validateVitalPayload_(payload, tempOptional) {
  if (!payload || !allUsers_().some(function (u) { return u.id === payload.userId; })) {
    throw new Error('利用者が見つかりません。');
  }
  var limits = {
    systolic: [60, 250], diastolic: [30, 150], pulse: [30, 220],
    temp: [30, 45], spo2: [50, 100], weight: [20, 250],
  };
  var optional = { spo2: true, weight: true, temp: !!tempOptional };
  Object.keys(limits).forEach(function (key) {
    if (optional[key] && String(payload[key] == null ? '' : payload[key]) === '') return; // SpO2・体重(2回目以降は体温も)は任意
    if (key === 'temp' && String(payload[key] == null ? '' : payload[key]) === '') {
      throw new Error('体温を入力してください(本日1回目の測定は体温が必要です)。');
    }
    var value = Number(payload[key]);
    var range = limits[key];
    if (payload[key] === '' || !isFinite(value) || value < range[0] || value > range[1]) {
      throw new Error('バイタル値の形式または範囲が正しくありません。');
    }
  });
  if (Number(payload.diastolic) >= Number(payload.systolic)) {
    throw new Error('下の血圧は上の血圧より小さい値にしてください。');
  }
}

/** バイタル閾値判定(クライアントのライブ表示と同一ロジック) */
function evaluateVitalAlerts_(draft, prev) {
  var alerts = [];
  var sys = Number(draft.systolic);
  if (draft.systolic !== '' && !isNaN(sys)) {
    if (sys >= 160) {
      alerts.push('収縮期血圧が高値です(160以上)。運動可否を看護師に確認してください');
    } else if (prev && sys - prev.systolic >= 20) {
      alerts.push('収縮期血圧が前回より高めです。運動前に再測定を推奨');
    }
  }
  var spo2 = Number(draft.spo2);
  if (draft.spo2 !== '' && !isNaN(spo2) && spo2 <= 92) {
    alerts.push('SpO2が低めです(92%以下)。安静にして再測定してください');
  } else if (prev && draft.spo2 !== '' && prev.spo2 != null && prev.spo2 - spo2 >= 3) {
    alerts.push('SpO2が前回より' + (prev.spo2 - spo2) + '%低下しています。状態を確認してください');
  }
  // 体温は2回目以降の測定で空(''/null)のことがある。空は判定しない
  var temp = draft.temp == null || draft.temp === '' ? NaN : Number(draft.temp);
  if (!isNaN(temp) && temp >= 37.5) {
    alerts.push('体温が高めです(37.5℃以上)。本日の運動可否を確認してください');
  } else if (prev && prev.temp != null && !isNaN(temp) && Math.abs(temp - prev.temp) >= 1) {
    alerts.push('体温が前回から' + Math.abs(temp - prev.temp).toFixed(1) + '℃変化しています');
  }
  var dia = Number(draft.diastolic);
  if (prev && draft.diastolic !== '' && Math.abs(dia - prev.diastolic) >= 20) {
    alerts.push('拡張期血圧が前回から' + Math.abs(dia - prev.diastolic) + 'mmHg変化しています');
  }
  var pulse = Number(draft.pulse);
  if (prev && draft.pulse !== '' && Math.abs(pulse - prev.pulse) >= 25) {
    alerts.push('脈拍が前回から' + Math.abs(pulse - prev.pulse) + '回/分変化しています');
  }
  return alerts;
}

/** 訓練記録保存。payload: {userId, exerciseId, amount, load, note} */
function apiSaveExercise_(payload) {
  var userExists = allUsers_().some(function (u) { return u.id === payload.userId; });
  var exercise = allExercises_().filter(function (e) { return e.id === payload.exerciseId; })[0];
  if (!userExists || !exercise) throw new Error('利用者または訓練種目が見つかりません。');
  // ワンタップ記録(実績のみ)。旧クライアントからの実施量・負荷つき記録も受け付ける
  var quick = String(payload.amount) === '実施' && String(payload.load || '') === '';
  if (!quick) {
    if (exercise.amountOptions.indexOf(String(payload.amount)) < 0) throw new Error('実施量が正しくありません。');
    if (['軽い', 'ふつう', '強い'].indexOf(String(payload.load)) < 0) throw new Error('負荷レベルが正しくありません。');
  }
  var note = String(payload.note || '').trim();
  if (note.length > 200) throw new Error('所見は200文字以内で入力してください。');
  if (/^[=+\-@]/.test(note)) note = "'" + note;
  var rec = {
    id: newId_(), date: todayStr_(), time: nowTime_(),
    userId: payload.userId, exerciseId: payload.exerciseId,
    amount: String(payload.amount), load: String(payload.load), note: note,
  };
  assertCheckinNotCancelled_(rec.userId, rec.date);
  appendRow_('records', [
    rec.id, rec.date, rec.time, rec.userId, rec.exerciseId, rec.amount, rec.load, rec.note,
    currentStaffName_(),
  ]);
  return { record: rec };
}

/**
 * 15分コマ形式の訓練記録を一括保存する。
 * 1コマ目の準備運動は自動追加し、プルダウンで選んだ運動を保存する(準備運動＋15分×4枠)。
 * 2026-11-22 現場要望「同じ運動も選べるように」: 同じ運動を2コマ以上選べる(同じ日にあとから同じ運動を足すのも可)。
 * そのかわり、準備運動のほかのコマはその日の合計で4コマまで(以前は1回の保存で4種目まで・重なりは1つにまとめていた)
 */
var EXERCISE_SLOT_COUNT = 4;

function apiSaveExerciseBatch_(payload) {
  return saveExerciseBatch_(payload, {});
}

/**
 * 機能訓練の一括保存の本体。opts.skipIfRecorded(まとめて入力用): 本日すでに運動(準備運動のほか)を記録した方、
 * 運動を選ばずに準備運動まで記録済みの方には書かず {skipped: true, same, records} を返す。確かめはロックの中で行う
 * (2026-12-17 検証の指摘: 2台で同時に保存しても、通信が遅れて押し直しても二重に入らない)。
 * same は、記録済みの運動が今回選んだ運動と同じ(押し直しで1回目が入っていた)とき true。
 */
function saveExerciseBatch_(payload, opts) {
  opts = opts || {};
  var userExists = allUsers_().some(function (u) { return u.id === payload.userId; });
  if (!userExists) throw new Error('利用者が見つかりません。');
  var requested = Array.isArray(payload.exerciseIds) ? payload.exerciseIds : [];
  var date = todayStr_();
  var userId = String(payload.userId);
  var picked = [];
  requested.forEach(function (id) {
    id = String(id || '').trim();
    if (id && id !== 'prep') picked.push(id);
  });
  var byId = {};
  allExercises_().forEach(function (e) { byId[e.id] = e; });
  picked.forEach(function (id) {
    if (!byId[id]) throw new Error('訓練種目が見つかりません: ' + id);
  });
  var note = safeText_(payload.note, 300);
  // 「その他」は入力した運動名を「負荷」列に残す(この列は15分コマ形式では使っていない)
  var otherText = safeText_(payload.otherText, 40);
  if (picked.indexOf(OTHER_EXERCISE_ID) >= 0 && !otherText) throw new Error('「その他」の運動の内容を入力してください。');
  if (!picked.length && !opts.skipIfRecorded) {
    // 運動を選ばずに保存したとき: 準備運動がまだなら準備運動だけを記録、記録済みなら特記事項の書き足し(前と同じ)
    var prepDone = recordsOn_(date).some(function (r) { return r.userId === userId && r.exerciseId === 'prep'; });
    if (prepDone) return addExerciseNote_(userId, note);
  }
  var time = nowTime_();
  var records;
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    // 準備運動の有無と「1日4コマまで」は、ロックの中で読み直して数える(2026-11-22 点検の指摘: 2台で同時に保存しても5コマ以上入らない)
    invalidateRequestRows_('records');
    invalidateRequestRows_('voids');
    assertCheckinNotCancelled_(userId, date);
    var todays = recordsOn_(date).filter(function (r) { return r.userId === userId; });
    var prepRecorded = todays.some(function (r) { return r.exerciseId === 'prep'; });
    if (opts.skipIfRecorded) {
      var doneEx = todays.filter(function (r) { return r.exerciseId !== 'prep'; });
      if (doneEx.length || (!picked.length && todays.length)) {
        var key = function (list) { return list.slice().sort().join('|'); };
        var same = key(doneEx.map(function (r) { return r.exerciseId + ':' + (r.exerciseId === OTHER_EXERCISE_ID ? r.load : ''); })) ===
          key(picked.map(function (id) { return id + ':' + (id === OTHER_EXERCISE_ID ? otherText : ''); }));
        return { skipped: true, same: same, records: todays };
      }
    }
    if (picked.length) {
      var doneSlots = todays.filter(function (r) { return r.exerciseId !== 'prep'; }).length;
      var left = Math.max(0, EXERCISE_SLOT_COUNT - doneSlots);
      if (picked.length > left) {
        throw new Error('運動は準備運動のほかに1日' + EXERCISE_SLOT_COUNT + 'コマまでです。本日はあと' + left + 'コマ記録できます。');
      }
    }
    var ids = (prepRecorded ? [] : ['prep']).concat(picked);
    if (!prepRecorded && !byId.prep) throw new Error('訓練種目が見つかりません: prep');
    // 運動を選ばずに保存し、そのあいだに別の端末で準備運動が記録されたときは、特記事項の書き足しにする(ロックを外してから)
    if (ids.length) {
      records = ids.map(function (id, i) {
        return {
          id: newId_(), date: date, time: time, userId: userId,
          exerciseId: id, amount: '15分', load: id === OTHER_EXERCISE_ID ? otherText : '', note: i === 0 ? note : '',
        };
      });
      records.forEach(function (rec) {
        appendRowNoLock_('records', [
          rec.id, rec.date, rec.time, rec.userId, rec.exerciseId, rec.amount, rec.load, rec.note,
          currentStaffName_(),
        ]);
      });
    }
  } finally {
    lock.releaseLock();
  }
  if (!records) return addExerciseNote_(userId, note);
  return { records: records };
}

/**
 * 運動はもう記録してあり、特記事項だけを書き足すとき(休憩時間に行った介護整体など。2026-11-17 現場要望)。
 * 本日の特記事項のある記録(なければ準備運動)を、特記事項を書き足した新しい記録に置き換える(元の記録は取り消しとして残る)。
 */
function addExerciseNote_(userId, note) {
  if (!note) throw new Error('記録する運動を選ぶか、特記事項を入力してください。');
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    invalidateRequestRows_('records');
    invalidateRequestRows_('voids');
    var mine = recordsOn_(todayStr_()).filter(function (r) { return r.userId === userId; })
      .sort(exerciseOrder_);
    var holder = mine.filter(function (r) { return r.note; })[0] ||
      mine.filter(function (r) { return r.exerciseId === 'prep'; })[0] || mine[0];
    if (!holder) throw new Error('記録する運動を選んでください。');
    var base = holder.note.replace(/[。\s]+$/, '');
    var adding = note.replace(/[。\s]+$/, '');
    if (!adding) throw new Error('記録する運動を選ぶか、特記事項を入力してください。');
    // 通信が切れて押し直したときに、同じ文を2回つけない(点検の指摘)
    if (base === adding || base.slice(-(adding.length + 1)) === '。' + adding) {
      return { records: [holder], removed: [], unchanged: true, notebook: notebookStateToday_(userId) };
    }
    var merged = base ? base + '。' + adding : adding;
    if (merged.length > 300) throw new Error('特記事項は合わせて300文字以内にしてください。');
    var rec = {
      id: newId_(), date: holder.date, time: holder.time, userId: userId, exerciseId: holder.exerciseId,
      amount: holder.amount || '15分', load: holder.load || '', note: merged,
    };
    // 新しい記録を先に足し、そのあとで元の記録を取り消す(間で失敗しても、記録が消えずに二重に見えるだけにする。点検の指摘)
    // 元の記録のすぐ下に入れて、運動の並びを変えない(2026-12-18)
    insertRowAfterIdNoLock_('records', holder.id, [
      rec.id, rec.date, rec.time, rec.userId, rec.exerciseId, rec.amount, rec.load, rec.note, currentStaffName_(),
    ]);
    voidRecordNoLock_('records', holder.id, editStamp_());
    return { records: [rec], removed: [holder.id], notebook: notebookStateToday_(userId) };
  } finally {
    lock.releaseLock();
  }
}

/**
 * 運動の記録の並び(時刻順。同じ時刻なら準備運動を先に)。直した記録は同じ時刻で後ろの行に足されるため、
 * 同じ時刻の中で準備運動が後ろに回らないようにする(2026-11-17)
 */
function exerciseOrder_(a, b) {
  var ka = timeKey_(a.time), kb = timeKey_(b.time);
  if (ka !== kb) return ka < kb ? -1 : 1;
  var pa = a.exerciseId === 'prep' ? 0 : 1, pb = b.exerciseId === 'prep' ? 0 : 1;
  return pa - pb;
}

/** 当日の実施済み種目(時刻昇順) */
function apiGetTodayExercises_(userId) {
  var today = todayStr_();
  return recordsOn_(today)
    .filter(function (e) { return e.userId === userId; })
    .sort(exerciseOrder_);
}

// ---------------------------------------------------------------- 機能訓練のまとめて入力(2026-12-17 現場要望・原山さん了承)
// 受付画面の各部の「受付済み」の下のボタンから、その部の方の運動(準備運動＋4コマ)をホワイトボードを見ながら一覧で選び、まとめて保存する。
// 当初は写真をAIで読む案だったが、無料で運用するため写真の読み取りはやめた(外部への送信なし)。
var BULK_EXERCISE_MAX_USERS_ = 40;

/**
 * 選んだ方の機能訓練をまとめて保存する。payload: {dayPart, items:[{userId, exerciseIds, otherText}]}
 * 1人ずつ今の保存の本体(saveExerciseBatch_ の skipIfRecorded)を使う。本日の受付がない方・取り消された方・すでに運動を記録した方は保存しない(上書きしない)。
 * 返す: {results:[{userId, name, status:'saved'|'skipped'|'error', message, records}]}
 */
function apiSaveBulkExercises_(payload) {
  payload = payload || {};
  var part = normalizeDayPart_(payload.dayPart);
  if (!part) throw new Error('午前の部か午後の部を選んでください。');
  var items = Array.isArray(payload.items) ? payload.items : [];
  if (!items.length) throw new Error('保存する方を選んでください。');
  if (items.length > BULK_EXERCISE_MAX_USERS_) throw new Error('一度に保存できるのは' + BULK_EXERCISE_MAX_USERS_ + '名までです。');
  var seen = {};
  items.forEach(function (it) {
    var id = String((it && it.userId) || '');
    if (!id) throw new Error('利用者が選ばれていない方がいます。');
    if (seen[id]) throw new Error('同じ方が2回選ばれています。');
    seen[id] = true;
  });
  var users = {};
  allUsers_().forEach(function (u) { users[u.id] = u; });
  var today = todayStr_();
  return { results: items.map(function (it) {
    var userId = String(it.userId);
    var name = users[userId] ? users[userId].name : '';
    try {
      if (!users[userId]) return { userId: userId, status: 'error', message: '利用者が見つかりません。' };
      invalidateRequestRows_('checkins');
      invalidateRequestRows_('records');
      invalidateRequestRows_('voids');
      if (!checkinsOn_(today).some(function (c) { return c.userId === userId; })) {
        return { userId: userId, name: name, status: 'skipped', message: '本日の受付がありません。先に受付してください。' };
      }
      var ids = (Array.isArray(it.exerciseIds) ? it.exerciseIds : []).map(function (x) { return String(x || '').trim(); })
        .filter(function (x) { return x && x !== 'prep'; });
      if (ids.length > EXERCISE_SLOT_COUNT) return { userId: userId, name: name, status: 'error', message: '運動は' + EXERCISE_SLOT_COUNT + 'コマまでです。' };
      // 記録済みかどうかは、保存の本体がロックの中で確かめる(同時に保存しても二重に入らない)
      var saved = saveExerciseBatch_({ userId: userId, exerciseIds: ids, otherText: it.otherText || '', note: '' }, { skipIfRecorded: true });
      if (saved.skipped && saved.same) {
        return { userId: userId, name: name, status: 'saved', already: true, message: '同じ内容で保存済みでした(二重には保存していません)。', records: saved.records || [] };
      }
      if (saved.skipped) {
        return { userId: userId, name: name, status: 'skipped', message: '本日の運動はすでに記録されています(上書きしません)。' };
      }
      return { userId: userId, name: name, status: 'saved', records: saved.records || [] };
    } catch (e) {
      return { userId: userId, name: name, status: 'error', message: String((e && e.message) || e) };
    }
  }) };
}

// ---------------------------------------------------------------- 当日の記録を直す(2026-11-17 現場要望)
// 機能訓練の急なメニュー変更・バイタルの書き足しや入力間違いのため、当日の記録をあとから直せるようにする。
// 元の記録は消さずに「取り消し」(取消記録シート。取消日時・取消者が残る)にし、直した内容を同じ日付・同じ時刻の
// 新しい記録として足す(記録者は直した職員)。シートの列は増やさない(前の版へ戻しても読める)。
// 直せるのは本日の記録だけ。別の端末で先に直された・取り消された記録は直さずに知らせる。

/** 本日・この利用者の、まだ取り消されていない記録を ID で探す(なければ例外) */
function todayRecordFor_(kind, userId, recordId) {
  var list = kind === 'vitals' ? vitalsOn_(todayStr_()) : recordsOn_(todayStr_());
  var found = list.filter(function (r) { return r.id === String(recordId || '') && r.userId === String(userId || ''); })[0];
  if (!found) throw new Error('この記録は、ほかの端末で直されたか取り消されたか、本日の記録ではありません。画面を読み込み直してください。');
  return found;
}

/** 元の記録を取り消しにする(ロックの中で呼ぶ) */
function voidRecordNoLock_(kind, recordId, stamp) {
  appendRowNoLock_('voids', [String(recordId), SHEETS[kind], stamp, currentStaffName_()]);
}

function editStamp_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd H:mm:ss');
}

/** この方の本日の連絡帳が、文章を保存済みか・印刷済み(連絡帳完了)か。直したあとに職員へ知らせるため */
function notebookStateToday_(userId) {
  var today = todayStr_();
  var entry = notebookEntry_(userId, today, false);
  var done = dailyStatusOn_(today).some(function (st) { return st.userId === userId && st.notebookDone; });
  return { saved: !!(entry && String(entry.comment || '').trim()), done: done };
}

/**
 * 本日の機能訓練の記録を1つ直す・取り消す。
 * payload: { userId, recordId, exerciseId?, otherText?, note?, remove? }
 *  - 準備運動は種目を変えられない(特記事項だけ直せる)。ほかの種目は、停止中でない種目か「その他」に変えられる(同じ日に同じ運動が2回あってもよい。2026-11-22)
 *  - remove=true は、その記録を取り消すだけ(新しい記録は足さない)
 */
function apiEditExerciseRecord_(payload) {
  payload = payload || {};
  var userId = String(payload.userId || '');
  if (!allUsers_().some(function (u) { return u.id === userId; })) throw new Error('利用者が見つかりません。');
  var note = safeText_(payload.note, 300);
  var otherText = safeText_(payload.otherText, 40);
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    // ほかの端末の保存・取り消しを待ってから読み直す
    invalidateRequestRows_('records');
    invalidateRequestRows_('voids');
    var old = todayRecordFor_('records', userId, payload.recordId);
    var stamp = editStamp_();
    if (payload.remove) {
      voidRecordNoLock_('records', old.id, stamp);
      return { removed: old.id, record: null, notebook: notebookStateToday_(userId) };
    }
    var exerciseId = String(payload.exerciseId || old.exerciseId);
    if (old.exerciseId === 'prep' && exerciseId !== 'prep') throw new Error('準備運動はほかの運動に変えられません。特記事項だけ直せます。');
    if (old.exerciseId !== 'prep' && exerciseId === 'prep') throw new Error('準備運動には変えられません。');
    var exercise = allExercises_().filter(function (e) { return e.id === exerciseId; })[0];
    // 種目の一覧から消した種目の記録も、種目を変えなければ特記事項を直せる(点検の指摘)
    if (!exercise && exerciseId !== old.exerciseId) throw new Error('訓練種目が見つかりません: ' + exerciseId);
    if (!exercise) exercise = { id: exerciseId, name: exerciseId, active: true };
    if (exerciseId !== old.exerciseId && exercise.active === false) throw new Error('停止中の種目には変えられません。');
    // 本日すでにある運動にも変えられる(2026-11-22 現場要望「同じ運動も選べるように」。以前は本日まだない運動だけ)
    if (exerciseId === OTHER_EXERCISE_ID && !otherText) throw new Error('「その他」の運動の内容を入力してください。');
    var rec = {
      id: newId_(), date: old.date, time: old.time, userId: userId, exerciseId: exerciseId,
      amount: old.amount || '15分', load: exerciseId === OTHER_EXERCISE_ID ? otherText : '', note: note,
    };
    if (rec.exerciseId === old.exerciseId && rec.load === (old.exerciseId === OTHER_EXERCISE_ID ? old.load : '') && rec.note === old.note) {
      return { removed: null, record: old, unchanged: true, notebook: notebookStateToday_(userId) };
    }
    // 新しい記録を先に足し、そのあとで元の記録を取り消す(間で失敗しても記録が消えない)
    // 元の記録のすぐ下に入れて、直した運動が最後に回らないようにする(2026-12-18 現場要望)
    insertRowAfterIdNoLock_('records', old.id, [
      rec.id, rec.date, rec.time, rec.userId, rec.exerciseId, rec.amount, rec.load, rec.note, currentStaffName_(),
    ]);
    voidRecordNoLock_('records', old.id, stamp);
    return { removed: old.id, record: rec, notebook: notebookStateToday_(userId) };
  } finally {
    lock.releaseLock();
  }
}

/**
 * 本日のバイタルを1回分直す・取り消す。payload は apiSaveVitals_ と同じ項目に recordId(と remove)を足したもの。
 * 体温は、その日にほかに体温のある測定がなければ必須(もともと体温のない記録を直すときは省略できる)。
 * 警告は直した値で判定し直す(前回値は apiSaveVitals_ と同じ、本日より前の最新)。
 */
function apiEditVital_(payload) {
  payload = payload || {};
  var userId = String(payload.userId || '');
  if (!allUsers_().some(function (u) { return u.id === userId; })) throw new Error('利用者が見つかりません。');
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    invalidateRequestRows_('vitals');
    invalidateRequestRows_('voids');
    var old = todayRecordFor_('vitals', userId, payload.recordId);
    var stamp = editStamp_();
    if (payload.remove) {
      voidRecordNoLock_('vitals', old.id, stamp);
      return { removed: old.id, record: null, notebook: notebookStateToday_(userId) };
    }
    // 体温は、その日にほかに体温のある測定がないときだけ必要(もともと体温のない記録を直すときは省略できる)
    var otherTemp = vitalsOn_(todayStr_()).some(function (v) { return v.userId === userId && v.id !== old.id && v.temp != null; });
    validateVitalPayload_(payload, otherTemp || old.temp == null);
    var prev = apiGetVitalContext_(userId).prev;
    var alerts = evaluateVitalAlerts_(payload, prev);
    var rec = {
      id: newId_(), date: old.date, time: old.time, userId: userId,
      systolic: Number(payload.systolic) || 0, diastolic: Number(payload.diastolic) || 0,
      pulse: Number(payload.pulse) || 0, temp: payload.temp == null || String(payload.temp) === '' ? null : Number(payload.temp),
      spo2: payload.spo2 == null || String(payload.spo2) === '' ? null : Number(payload.spo2),
      weight: payload.weight == null || String(payload.weight) === '' ? null : Number(payload.weight),
      flagged: alerts.length > 0, alerts: alerts,
      conditionNote: safeText_(payload.conditionNote, 300),
    };
    // 新しい記録を先に足し、そのあとで元の記録を取り消す(間で失敗しても記録が消えない)
    appendRowNoLock_('vitals', [
      rec.id, rec.date, rec.time, rec.userId,
      rec.systolic, rec.diastolic, rec.pulse, rec.temp === null ? '' : rec.temp,
      rec.spo2 === null ? '' : rec.spo2, rec.weight === null ? '' : rec.weight,
      rec.flagged, rec.alerts.join(' / '), rec.conditionNote, currentStaffName_(),
    ]);
    voidRecordNoLock_('vitals', old.id, stamp);
    return { removed: old.id, record: rec, notebook: notebookStateToday_(userId) };
  } finally {
    lock.releaseLock();
  }
}

/** 脳トレの実施内容を1件記録する(前の画面との互換のため残す)。 */
function apiSaveCognitive_(payload) {
  var res = apiSaveCognitiveSet_({
    userId: payload.userId, date: payload.date, note: payload.note,
    items: [{
      activity: payload.activity, level: payload.level, number: payload.number,
      durationMinutes: payload.durationMinutes, metricValue: payload.metricValue, metricUnit: payload.metricUnit,
    }],
  });
  return res.records[0];
}

var COGNITIVE_SET_MAX_ = 8;      // 1回に記録できる行の数(手書きメモの「実施プログラム」の行)
var COGNITIVE_CODE_MAX_ = 20;    // レベル・番号の字数

/**
 * 脳トレを手書きメモの形でまとめて記録する(2026-11-25 現場要望)。
 * payload: { userId, date, note(様子。その日の分をまとめて1つ), items: [{ activity, level, number, durationMinutes, metricValue, metricUnit }] }
 * 行ごとに脳トレ記録の行を1つ作り、様子はどの行にも同じ文で残す(同じ時刻・同じ様子の行は画面で1回分として見せる)。
 * 1行でも直すところがあれば、どの行も保存しない。
 */
function apiSaveCognitiveSet_(payload) {
  payload = payload || {};
  var userExists = allUsers_().some(function (u) { return u.id === payload.userId; });
  if (!userExists) throw new Error('利用者が見つかりません。');
  var items = Array.isArray(payload.items) ? payload.items : [];
  if (!items.length) throw new Error('脳トレの実施内容を入力してください。');
  if (items.length > COGNITIVE_SET_MAX_) throw new Error('一度に記録できるのは' + COGNITIVE_SET_MAX_ + '行までです。');
  var date = recordDateFor_(payload.date);
  var today = date === todayStr_();
  var note = safeText_(payload.note, 300);
  var time = today ? nowTime_() : ''; // 当日以外の日付で入れたときは、実施した時刻が分からないので空にする
  var enteredAt = editStamp_();
  var recs = items.map(function (it, i) {
    it = it || {};
    var where = items.length > 1 ? (i + 1) + '行目の' : '';
    var activity = safeText_(it.activity, 120);
    if (!activity) throw new Error(where + '実施内容を選ぶか入力してください。');
    var level, number;
    try {
      level = safeText_(it.level, COGNITIVE_CODE_MAX_);
      number = safeText_(it.number, COGNITIVE_CODE_MAX_);
    } catch (e) {
      throw new Error(where + 'レベル・番号は' + COGNITIVE_CODE_MAX_ + '文字以内で入力してください。');
    }
    return {
      id: newId_(), date: date, time: time, userId: payload.userId,
      activity: activity, note: note, level: level, number: number,
      durationMinutes: numericOrNull_(it.durationMinutes, 0, 600, where + '所要時間'),
      metricValue: numericOrNull_(it.metricValue, -999999, 999999, where + '成果数値'),
      metricUnit: safeText_(it.metricUnit, 12),
      enteredAt: enteredAt,
    };
  });
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    assertCheckinNotCancelled_(payload.userId, date);
    var staffName = currentStaffName_();
    var extrasOk = true;
    try {
      ensureTrailingHeader_(sheet_('cognitive'), 'cognitive');
    } catch (e) {
      // 列が使えないとき: 当日でレベル・番号がなければ今までどおり保存する。そうでなければ保存しない
      var needExtras = !today || recs.some(function (r) { return r.level || r.number; });
      if (needExtras) throw e;
      extrasOk = false;
    }
    var rows = recs.map(function (rec) {
      var row = [rec.id, rec.date, rec.time, rec.userId, rec.activity, rec.note, staffName,
        rec.durationMinutes == null ? '' : rec.durationMinutes,
        rec.metricValue == null ? '' : rec.metricValue, rec.metricUnit];
      if (extrasOk) return row.concat([rec.enteredAt, rec.level, rec.number]);
      rec.enteredAt = '';
      return row;
    });
    // appendRowsNoLock_ は HEADERS の幅で切るので使わない(右の入力日時・レベル・番号まで書く)
    var sh = sheet_('cognitive');
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setNumberFormat('@')
      .setValues(rows.map(function (r) { return r.map(String); }));
    invalidateRequestRows_('cognitive');
  } finally {
    lock.releaseLock();
  }
  return { records: recs };
}

function numericOrNull_(value, min, max, label) {
  if (value == null || String(value).trim() === '') return null;
  var n = Number(value);
  if (!isFinite(n) || n < min || n > max) {
    throw new Error(label + 'は' + min + '〜' + max + 'の数字で入力してください。');
  }
  return n;
}

/** 体力測定・HDS-R・MMSEの結果を共通形式で記録する。 */
function apiSaveAssessment_(payload) {
  var userExists = allUsers_().some(function (u) { return u.id === payload.userId; });
  var allowed = ['体力測定', 'HDS-R', 'MMSE'];
  if (!userExists) throw new Error('利用者が見つかりません。');
  if (allowed.indexOf(String(payload.type)) < 0) throw new Error('評価種別を選択してください。');
  var result = safeText_(payload.result, 120);
  if (!result) throw new Error('評価結果を入力してください。');
  var rec = {
    id: newId_(), date: recordDateFor_(payload.date), userId: payload.userId,
    type: String(payload.type), result: result, detail: safeText_(payload.detail, 500),
    item: safeText_(payload.item, 40), // 体力測定の種目名(TUG・握力など)
    enteredAt: editStamp_(),
  };
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    assertCheckinNotCancelled_(rec.userId, rec.date);
    var row = withEnteredAt_('assessments', [rec.id, rec.date, rec.userId, rec.type, rec.result, rec.detail, currentStaffName_(), rec.item],
      rec.date, rec.enteredAt);
    if (row.length <= HEADERS.assessments.length) rec.enteredAt = '';
    appendRowNoLock_('assessments', row);
  } finally {
    lock.releaseLock();
  }
  return rec;
}

var GRIP_SIDES = ['右', '左'];

/**
 * 体力測定・HDS-R・MMSE の記録を、あとから直す・取り消す(2026-12-21 現場要望「間違えて登録したときに後から直したい」)。
 * payload: { userId, recordId, date?, item?, result?, detail?, remove? }
 *  - 運動・バイタルの直しと同じく、元の記録は消さずに取り消し(取消記録シートに取消日時・取消者が残る)にし、
 *    直した内容を元の行のすぐ下に新しい記録として足す(記録者は直した職員)。シートの列は増やさない
 *  - 体力測定は過去の日付でも入力できるため、本日以外の記録も直せる(原山さん 12/21 了承)。職員ならだれでも
 *  - 測定日を変えるときは、保存と同じ範囲(今日〜1年前)だけ。測定日を変えなければ1年より前の記録も直せる
 *  - 評価の種類(体力測定・HDS-R・MMSE)は変えられない。種目は体力測定だけ
 */
function apiEditAssessment_(payload) {
  payload = payload || {};
  var userId = String(payload.userId || '');
  if (!allUsers_().some(function (u) { return u.id === userId; })) throw new Error('利用者が見つかりません。');
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    // ほかの端末の保存・取り消しを待ってから読み直す
    invalidateRequestRows_('assessments');
    invalidateRequestRows_('voids');
    var recordId = String(payload.recordId || '');
    var old = allAssessments_().filter(function (a) { return a.id === recordId && a.userId === userId; })[0];
    if (!old) throw new Error('この記録は、ほかの端末で直されたか取り消されています。画面を読み込み直してください。');
    var stamp = editStamp_();
    if (payload.remove) {
      voidRecordNoLock_('assessments', old.id, stamp);
      return { removed: old.id, record: null };
    }
    var dateText = String(payload.date == null ? '' : payload.date).trim();
    var date = !dateText || dateText === old.date ? old.date : recordDateFor_(dateText);
    var item = old.type === '体力測定' ? safeText_(payload.item == null ? old.item : payload.item, 40) : old.item;
    if (old.type === '体力測定' && !item) throw new Error('測定種目を選択してください。');
    var result = safeText_(payload.result, 120);
    if (!result) throw new Error('結果を入力してください。');
    var detail = safeText_(payload.detail, 500);
    if (date === old.date && item === old.item && result === old.result && detail === old.detail) {
      return { removed: null, record: old, unchanged: true };
    }
    if (date !== old.date) assertCheckinNotCancelled_(userId, date);
    var rec = {
      id: newId_(), date: date, userId: userId, type: old.type, result: result, detail: detail,
      item: item, enteredAt: stamp,
    };
    var row = withEnteredAt_('assessments', [rec.id, rec.date, rec.userId, rec.type, rec.result, rec.detail, currentStaffName_(), rec.item],
      rec.date, rec.enteredAt);
    if (row.length <= HEADERS.assessments.length) rec.enteredAt = '';
    // 新しい記録を先に足し、そのあとで元の記録を取り消す(間で失敗しても記録が消えない)
    insertRowAfterIdNoLock_('assessments', old.id, row);
    voidRecordNoLock_('assessments', old.id, stamp);
    return { removed: old.id, record: rec };
  } finally {
    lock.releaseLock();
  }
}

/** 選んだ日の評価記録(体力測定の一括入力で「その日に記録済み」を出すため。2026-11-22) */
function apiGetAssessmentsOn_(date) {
  return { date: recordDateFor_(date), assessments: assessmentsOn_(recordDateFor_(date)) };
}

/**
 * 体力測定を1種目ずつ、利用者複数名分まとめて保存する。測定日は payload.date(空なら今日)。
 * 2026-11-22 まではサーバーの当日日付を自動で使っていた(現場要望「過去のデータを入れたい」で日付を選べるように)
 */
function apiSaveAssessmentBatch_(payload) {
  var item = safeText_(payload.item, 40);
  if (!item) throw new Error('測定種目を選択してください。');
  var entries = Array.isArray(payload.entries) ? payload.entries : [];
  if (!entries.length) throw new Error('結果が入力された利用者がいません。');
  if (entries.length > 200) throw new Error('一度に保存できるのは200件までです。');
  var users = {};
  allUsers_().forEach(function (u) { users[u.id] = true; });
  var seen = {};
  var date = recordDateFor_(payload.date);
  var enteredAt = editStamp_();
  var records = [];
  entries.forEach(function (entry) {
    var userId = String(entry.userId || '');
    // 握力は右・左を別の種目「握力(右)」「握力(左)」として残す(グラフも左右別になる)
    var side = String(entry.side || '');
    var recItem = item === '握力' && GRIP_SIDES.indexOf(side) >= 0 ? '握力(' + side + ')' : item;
    var key = userId + '|' + recItem;
    if (!users[userId] || seen[key]) return;
    var result = safeText_(entry.result, 120);
    if (!result) return;
    seen[key] = true;
    records.push({
      id: newId_(), date: date, userId: userId, type: '体力測定', item: recItem,
      result: result, detail: safeText_(entry.detail, 500), enteredAt: enteredAt,
    });
  });
  if (!records.length) throw new Error('保存できる測定結果がありません。');
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (date === todayStr_()) {
      // 本日の受付を取り消した方が入っていたら、全員分を保存せずに知らせる(2026-11-25)
      invalidateRequestRows_('checkins');
      invalidateRequestRows_('voids');
      var nameOf = {};
      allUsers_().forEach(function (u) { nameOf[u.id] = u.name; });
      var cancelled = [];
      records.forEach(function (rec) {
        if (cancelled.indexOf(nameOf[rec.userId]) < 0 && checkinCancelledToday_(rec.userId, date)) cancelled.push(nameOf[rec.userId]);
      });
      if (cancelled.length) {
        throw new Error(cancelled.join('・') + ' さんの本日の受付は取り消されています。どなたの分も保存していません。その方の結果を空にしてから保存し直してください。');
      }
    }
    // 入力日時の列は1回だけ確かめる(全員分で同じ)
    var stampCell = withEnteredAt_('assessments', [], date, enteredAt);
    records.forEach(function (rec) {
      if (!stampCell.length) rec.enteredAt = '';
      appendRowNoLock_('assessments', [rec.id, rec.date, rec.userId, rec.type, rec.result,
        rec.detail, currentStaffName_(), rec.item].concat(stampCell));
    });
  } finally {
    lock.releaseLock();
  }
  return { records: records, date: date };
}

/** 脳トレメニューの追加・変更(管理者のみ)。id が空なら新規 */
function apiAdminSaveCognitiveMenu_(payload) {
  var name = safeText_(payload.name, 60);
  if (!name) throw new Error('内容を入力してください');
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sh = sheet_('cognitiveMenu');
    var id = String(payload.id || '').trim();
    var active = payload.active === false ? 'false' : 'true';
    if (id) {
      var idx = findRowById_(sh, id);
      if (idx < 0) throw new Error('対象のメニューが見つかりません');
      sh.getRange(idx, 1, 1, 3).setNumberFormat('@').setValues([[id, name, active]]);
      invalidateRequestRows_('cognitiveMenu');
    } else {
      id = 'cm' + Date.now().toString(36);
      appendRowNoLock_('cognitiveMenu', [id, name, active]);
    }
    return { cognitiveMenu: allCognitiveMenu_() };
  } finally {
    lock.releaseLock();
  }
}

/**
 * 実施した運動(種目マスタ)の追加・停止/再開(管理者のみ)。過去の記録とつながるため削除はしない。
 * payload: { id?, name, active }  id が空なら新規(末尾に追加)
 */
function apiAdminSaveExercise_(payload) {
  payload = payload || {};
  var name = safeText_(payload.name, 40);
  if (!name) throw new Error('運動の名前を入力してください');
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sh = sheet_('exercises');
    var id = String(payload.id || '').trim();
    var active = payload.active === false ? 'false' : 'true';
    if (id === 'prep' && active === 'false') throw new Error('準備運動は止められません');
    var same = allExercisesFresh_().filter(function (e) {
      return e.id !== id && exerciseNameKey_(e.name) === exerciseNameKey_(name);
    })[0];
    if (same) throw new Error('「' + same.name + '」はすでにあります' + (same.active ? '' : '(停止中。「再開」で戻せます)'));
    if (id) {
      var idx = findRowById_(sh, id);
      if (idx < 0) throw new Error('対象の運動が見つかりません');
      sh.getRange(idx, 2, 1, 1).setNumberFormat('@').setValues([[name]]);
      sh.getRange(idx, 7, 1, 1).setNumberFormat('@').setValues([[active]]);
    } else {
      id = 'ex' + Date.now().toString(36);
      var row = [id, name, name, '実施時間', '15分', '', active];
      // 追加した運動はプルダウンの「その他」の直前に入れる(停止した旧種目や「その他」の後ろに回さない)
      var otherIdx = findRowById_(sh, OTHER_EXERCISE_ID);
      var lastRow = sh.getLastRow();
      if (otherIdx >= 2) {
        var width = HEADERS.exercises.length;
        var tail = sh.getRange(otherIdx, 1, lastRow - otherIdx + 1, width).getValues().map(function (r) { return r.map(String); });
        sh.getRange(otherIdx, 1, tail.length + 1, width).setNumberFormat('@').setValues([row].concat(tail));
      } else {
        appendRowNoLock_('exercises', row);
      }
    }
    invalidateRequestRows_('exercises');
    CacheService.getScriptCache().remove('master-v4-exercises');
    return { exercises: allExercisesFresh_() };
  } finally {
    lock.releaseLock();
  }
}

/** 運動の並び順を1つ上/下へ(管理者のみ)。dir: -1=上 / 1=下。準備運動は先頭のまま */
function apiAdminMoveExercise_(id, dir) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sh = sheet_('exercises');
    var idx = findRowById_(sh, String(id || ''));
    if (idx < 0) throw new Error('対象の運動が見つかりません');
    var to = idx + (Number(dir) < 0 ? -1 : 1);
    if (to < 2 || to > sh.getLastRow()) return { exercises: allExercisesFresh_() };
    var width = HEADERS.exercises.length;
    var a = sh.getRange(idx, 1, 1, width).getValues()[0].map(String);
    var b = sh.getRange(to, 1, 1, width).getValues()[0].map(String);
    if (a[0] === 'prep' || b[0] === 'prep') return { exercises: allExercisesFresh_() };
    sh.getRange(idx, 1, 1, width).setNumberFormat('@').setValues([b]);
    sh.getRange(to, 1, 1, width).setNumberFormat('@').setValues([a]);
    invalidateRequestRows_('exercises');
    CacheService.getScriptCache().remove('master-v4-exercises');
    return { exercises: allExercisesFresh_() };
  } finally {
    lock.releaseLock();
  }
}

/** キャッシュを通さずに種目マスタを読む(管理画面の変更直後) */
function allExercisesFresh_() { return rows_('exercises').map(toExercise_); }

/** 脳トレメニューの削除(管理者のみ)。過去の記録は残る */
function apiAdminDeleteCognitiveMenu_(id) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sh = sheet_('cognitiveMenu');
    var idx = findRowById_(sh, id);
    if (idx < 0) throw new Error('対象のメニューが見つかりません');
    sh.deleteRow(idx);
    invalidateRequestRows_('cognitiveMenu');
    return { cognitiveMenu: allCognitiveMenu_() };
  } finally {
    lock.releaseLock();
  }
}

/** 連絡帳作成に必要な1日分の記録をまとめて返す。 */
function apiGetCommunicationBook_(userId, date) {
  var user = allUsers_().filter(function (u) { return u.id === userId; })[0];
  if (!user) throw new Error('利用者が見つかりません。');
  var target = validDateStr_(date || todayStr_());
  var book = apiGetCommunicationBookCore_(user, target);
  book.entry = notebookEntry_(userId, target, true);
  return book;
}

function apiGetCommunicationBookCore_(user, target) {
  var userId = user.id;
  var checkin = null;
  checkinsOn_(target).forEach(function (c) {
    if (c.userId === userId) checkin = c;
  });
  // 再測定した日は全部を測った時刻順で返す(連絡帳に時刻つきで並べる)。vital は最後の値(従来どおり)
  var vitals = vitalsOn_(target)
    .filter(function (v) { return v.userId === userId; })
    .sort(function (a, b) { return timeKey_(a.time) < timeKey_(b.time) ? -1 : timeKey_(a.time) > timeKey_(b.time) ? 1 : 0; });
  var vital = vitals.length ? vitals[vitals.length - 1] : null;
  var exercises = recordsOn_(target)
    .filter(function (e) { return e.userId === userId; })
    .sort(exerciseOrder_);
  var cognitive = cognitiveOn_(target)
    .filter(function (e) { return e.userId === userId; })
    .sort(function (a, b) { return timeKey_(a.time) < timeKey_(b.time) ? -1 : 1; });
  return {
    user: { id: user.id, name: user.name, plan: user.plan }, date: target, checkin: checkin, vital: vital, vitals: vitals,
    exercises: exercises, cognitiveRecords: cognitive,
  };
}

// ---------------------------------------------------------------- 連絡帳の本文・写真

// 写真は1セル(上限5万文字)に収まらない大きさまで許し、「写真」列とその右の見出しなしの列に分けて入れる
// (2026-11-13 現場「写真の画質をもう少し良く」)。見出しを足さないのは、前の版へ戻したときに
// 列の確認(ensureSchema_)で止まらないようにするため。前の版で保存した写真(1セル)もそのまま読める。
var NOTEBOOK_PHOTO_CELL_CHARS = 47000; // 1セルに入れる文字数
var NOTEBOOK_PHOTO_CELLS = 3;          // 写真に使う列数(H〜J列)
var NOTEBOOK_PHOTO_COL = 8;            // 「写真」列(H列)
var NOTEBOOK_PHOTO_MAX_CHARS = NOTEBOOK_PHOTO_CELL_CHARS * NOTEBOOK_PHOTO_CELLS; // 端末側で縮小してから送る

/** 写真(dataURL)を列数ぶんのセルに分ける。空きは '' */
function splitNotebookPhoto_(photo) {
  var parts = [];
  for (var i = 0; i < NOTEBOOK_PHOTO_CELLS; i++) {
    parts.push(String(photo || '').substr(i * NOTEBOOK_PHOTO_CELL_CHARS, NOTEBOOK_PHOTO_CELL_CHARS));
  }
  return parts;
}

/** 分けて入れた写真を1つにつなぐ。values は「写真」列から右のセルの並び */
function joinNotebookPhoto_(values) {
  return (values || []).map(function (v) { return String(v || ''); }).join('');
}
var NOTEBOOK_PHOTO_KEEP_DAYS = 31;     // 印刷後の写真は1か月で消し、スプレッドシートの肥大化を防ぐ

/** 連絡帳シートの日付・利用者ID列だけを読み、[{row, date, userId}] を返す(写真列は読まない) */
function notebookIndex_() {
  var sh = sheet_('notebooks');
  var last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 2, last - 1, 2).getDisplayValues().map(function (r, i) {
    return { row: i + 2, date: String(r[0]), userId: String(r[1]) };
  });
}

function toNotebookEntry_(r) {
  return {
    id: String(r[0]), date: dateStr_(r[1]), userId: String(r[2]), comment: String(r[3] || ''),
    hasPhoto: String(r[4]) === 'true', updatedBy: String(r[5] || ''), updatedAt: String(r[6] || ''),
  };
}

/** 利用者×日付の入力内容。withPhoto=true のときだけ写真本体を読む */
function notebookEntries_(date, userIds, withPhoto) {
  var want = {};
  (userIds || []).forEach(function (id) { want[String(id)] = true; });
  var sh = sheet_('notebooks');
  var found = {};
  notebookIndex_().forEach(function (x) {
    if (x.date === date && (!userIds || want[x.userId])) found[x.userId] = x.row; // 同じ組は後の行を優先
  });
  var result = {};
  var rows = Object.keys(found).map(function (userId) { return found[userId]; }).sort(function (a, b) { return a - b; });
  if (!rows.length) return result;
  // 1行ずつ読むと人数分の往復になるため、近い行はまとめて読む(写真列を含めても当日分だけ)
  var width = NOTEBOOK_PHOTO_COL - 1;
  if (withPhoto) width = Math.min(sh.getMaxColumns(), NOTEBOOK_PHOTO_COL - 1 + NOTEBOOK_PHOTO_CELLS);
  var byRow = {};
  var start = 0;
  for (var i = 1; i <= rows.length; i++) {
    if (i === rows.length || rows[i] - rows[i - 1] > 30) {
      var from = rows[start], to = rows[i - 1];
      sh.getRange(from, 1, to - from + 1, width).getValues().forEach(function (values, k) { byRow[from + k] = values; });
      start = i;
    }
  }
  Object.keys(found).forEach(function (userId) {
    var values = byRow[found[userId]];
    var entry = toNotebookEntry_(values);
    entry.photo = withPhoto && entry.hasPhoto ? joinNotebookPhoto_(values.slice(NOTEBOOK_PHOTO_COL - 1)) : '';
    result[userId] = entry;
  });
  return result;
}

function notebookEntry_(userId, date, withPhoto) {
  return notebookEntries_(date, [userId], withPhoto)[userId] || null;
}

/**
 * 連絡帳「弐番館より」の上限(2026-11-25 原山さん決定。画面 Client.html NOTEBOOK_COMMENT_MAX と同じ)。
 * 長いと印刷で文字がとても小さくなるため。以前は600字まで受け付けていた(保存済みの長い文章は読むだけならそのまま)
 */
var NOTEBOOK_COMMENT_MAX_ = 100;

/**
 * 連絡帳の本文・写真を保存する(利用者×日付で上書き)。
 * payload: { userId, date, comment, photo?(dataURL), removePhoto? }
 * photo を省略した場合は既存の写真を維持する。
 */
function apiSaveNotebookEntry_(payload) {
  payload = payload || {};
  var userId = String(payload.userId || '');
  if (!allUsers_().some(function (u) { return u.id === userId; })) throw new Error('利用者が見つかりません。');
  var date = validDateStr_(payload.date || todayStr_());
  var comment = safeText_(payload.comment, NOTEBOOK_COMMENT_MAX_);
  var photo = null;
  if (payload.photo) {
    photo = String(payload.photo);
    if (!/^data:image\/jpeg;base64,[A-Za-z0-9+\/=]+$/.test(photo)) throw new Error('写真の形式が正しくありません。');
    if (photo.length > NOTEBOOK_PHOTO_MAX_CHARS) throw new Error('写真が大きすぎます。別の写真でお試しください。');
  }
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    assertCheckinNotCancelled_(userId, date);
    var sh = sheet_('notebooks');
    ensureColumns_(sh, NOTEBOOK_PHOTO_COL - 1 + NOTEBOOK_PHOTO_CELLS);
    var row = 0;
    notebookIndex_().forEach(function (x) { if (x.date === date && x.userId === userId) row = x.row; });
    var id = 'nb-' + date.replace(/-/g, '') + '-' + userId;
    var keepPhoto = '';
    if (row && photo === null && !payload.removePhoto) {
      keepPhoto = joinNotebookPhoto_(sh.getRange(row, NOTEBOOK_PHOTO_COL, 1, NOTEBOOK_PHOTO_CELLS).getValues()[0]);
    }
    var finalPhoto = payload.removePhoto ? '' : (photo !== null ? photo : keepPhoto);
    var values = [id, date, userId, comment, finalPhoto ? 'true' : '', currentStaffName_(),
      Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd H:mm:ss')].concat(splitNotebookPhoto_(finalPhoto));
    if (!row) row = sh.getLastRow() + 1;
    sh.getRange(row, 1, 1, values.length).setNumberFormat('@').setValues([values.map(String)]);
    invalidateRequestRows_('notebooks');
    purgeOldNotebookPhotos_(sh);
  } finally {
    lock.releaseLock();
  }
  // 職員が書き直した文を、文例の候補として集める(2026-11-17)。失敗しても連絡帳の保存は止めない
  if (payload.phrases) {
    try { collectNotebookPhrases_(payload.phrases, payload.phraseStyle); } catch (e) { console.warn('文例を集められませんでした: ' + ((e && e.message) || e)); }
  }
  return notebookEntry_(userId, date, false);
}

/** 古い連絡帳写真を1日1回だけ消す(本文は残す)。呼び出し側でロック取得済み */
function purgeOldNotebookPhotos_(sh) {
  var cache = CacheService.getScriptCache();
  var flag = 'notebook-purge-' + todayStr_();
  if (cache.get(flag)) return;
  cache.put(flag, '1', 21600);
  var last = sh.getLastRow();
  if (last < 2) return;
  var cutoff = Utilities.formatDate(new Date(Date.now() - NOTEBOOK_PHOTO_KEEP_DAYS * 86400000),
    Session.getScriptTimeZone(), 'yyyy-MM-dd');
  var rows = sh.getRange(2, 2, last - 1, 4).getDisplayValues(); // 日付〜写真あり
  rows.forEach(function (r, i) {
    if (String(r[3]) === 'true' && String(r[0]) < cutoff) {
      sh.getRange(i + 2, 5).setValue('');
      var n = Math.min(NOTEBOOK_PHOTO_CELLS, sh.getMaxColumns() - NOTEBOOK_PHOTO_COL + 1);
      var blank = []; for (var k = 0; k < n; k++) blank.push('');
      sh.getRange(i + 2, NOTEBOOK_PHOTO_COL, 1, n).setValues([blank]);
    }
  });
}

// ---------------------------------------------------------------- 連絡帳の文例(2026-11-17 原山さん了承)
// 職員が連絡帳の自動の文章を書き直して保存したとき、書き直した文だけを「候補」として集める。
// 管理者が管理画面で1文ずつ「使う」「直して使う」「使わない」を決め、「使う」にした文だけが自動の文章の言い回しに加わる。
//  - お名前・数字・体調や通院の言葉・ご家族の呼び方などを含む文は集めない(伏せて残すより確実なため)
//  - 利用者がだれか(利用者ID・元の連絡帳)は残さない。外部には送らない(このスプレッドシートの新しいシートだけ)
//  - 「使わない」にした文と、最後に集まってから90日たった候補は消す
// シートは HEADERS / SHEETS に入れず、初めて集めるときに作る(SCHEMA_VERSION を上げないので、前の版へ戻しても止まらない)
var PHRASE_SHEET_NAME_ = '連絡帳の文例';
var PHRASE_HEADERS_ = ['ID', '区分', '場所', '文', '状態', '回数', '最初に集めた日', '最後に集めた日', '決めた人', '決めた日'];
var PHRASE_STYLES_ = ['strong', 'gentle', 'mixed', 'other', 'plain', 'rest'];
var PHRASE_PLACES_ = ['書き出し', '締め'];
var PHRASE_CANDIDATE_ = '候補';
var PHRASE_USE_ = '使う';
var PHRASE_EX_MARK_ = '【運動】'; // その日の運動の名前に入れ替わる印
var PHRASE_MIN_LEN_ = 10;
var PHRASE_MAX_LEN_ = 80;
var PHRASE_KEEP_DAYS_ = 90;
var PHRASE_MAX_CANDIDATES_ = 500;
var PHRASE_PER_SAVE_ = 3;
// 以下の言葉の決まりは、画面の確認版(Client.html の MOCK_PHRASE)と同じにする(tests/test_notebook_phrases.cjs で答えを比べる)
// 11/17 4回目の点検: 数の書き方違い(一〇回・壱回・数回・いっかい)、年齢・生まれ年、呼び名、カタカナの名前、病名・お体、ご家庭の事情、
// 地名・施設名、ご家族へのお願い・注意の文を足した。機械では拾いきれないので、管理者が「使う」の前に読むことが最後の守り(管理画面に注意を出す)
var PHRASE_COUNT_WORDS_ = /[一二三四五六七八九十百千〇零壱弐参拾数何幾]+\s*(回|分|秒|度|歩|周|セット|キロ|メートル|時|日|月|年|歳|才|人|本|枚|個|往復|種目|種類|週)/;
var PHRASE_KANA_COUNT_ = /(いっ|に|さん|よん|ご|ろっ|なな|はっ|きゅう|じゅっ|じっ|ひゃっ|ひゃく|なん|すう)(かい(?!た)|ぷん|ふん|びょう|しゅう|ねん|さい)/;
var PHRASE_AGE_WORDS_ = /十を過ぎ|十代|米寿|喜寿|傘寿|卒寿|白寿|百寿|還暦|古希|古稀|長寿|誕生|生まれ|年齢|明治|大正|昭和|平成|令和/;
var PHRASE_HONORIFIC_ = /様(?!子|々)|さま(?!ざま)|さん|くん|君|ちゃん|氏|ばあ(?!い)|婆|爺|じいじ|じいちゃ/; // 「様子」「様々」「さまざま」「ばあい」は除く。「花ばあ」などの呼び名も止める
var PHRASE_HEALTH_WORDS_ = /痛|薬|通院|受診|病院|入院|退院|医師|看護|診察|検査|手術|治療|転倒|転ん|骨折|打撲|傷|腫れ|内出血|発熱|熱っぽ|血|体温|脈|酸素|便|尿|失禁|排泄|トイレ|咳|せき込|風邪|かぜ|鼻水|コロナ|インフル|めまい|ふらつ|吐|嘔|しびれ|痺れ|むくみ|浮腫|褥瘡|皮膚|認知症|糖尿|透析|体調|疲れ|眠|息切れ|膝|肩|腰|首|股関節|背中|骨|筋肉痛|病|症|パーキンソン|麻痺|まひ|杖|つえ|車いす|車椅子|車イス|歩行器|シルバーカー|物忘れ|もの忘れ|忘れっぽ|耳が|補聴器|聞き取りにく|聞こえにく|入れ歯|義歯|歯|食欲|食べ残|残され|完食|水分|むせ|誤嚥|飲み込|リウマチ|脳梗塞|脳出血|脳卒中|梗塞|がん(?!ば)|癌|腫瘍|ペースメーカー|心臓|心不全|リハビリ|見えにく|目が|視力|白内障|緑内障|障害|障がい|介助|要介護|要支援|おむつ|オムツ|徘徊|妄想|せん妄|不穏|喘息|ぜんそく|肺|胃|腸|肝臓|腎|貧血|右手|左手|右足|左足|右腕|左腕|片手|片足|手足|人工関節|インスリン|認知|震え|義足|ストーマ|お通じ|ぼんやり|うつらうつら|出にく/;
var PHRASE_FAMILY_WORDS_ = /娘|息子|孫|奥様|奥さん|旦那|ご主人|夫婦|妻|嫁|婿|兄|姉|弟|妹|親戚|父|母|家族|ご家庭|親子|両親|親御|親類|親族|身内|連れ合い|配偶者|亡くな|亡くされ|他界|葬|法事|法要|墓|仏壇|一人暮らし|ひとり暮らし|独り暮らし|独居|同居|別居|離婚|再婚|甥|姪|叔父|叔母|伯父|伯母|いとこ|従兄|従姉|生活保護|年金|お金|費用|借金|改修|引っ越|転居|財布|相続|後見|支払|手続き|校長|先生|教師|教員|お仕事|勤め|農家|役場/;
var PHRASE_PLACE_WORDS_ = /大町|松本|白馬|安曇野|池田|松川|小谷|長野|信州|信濃|木崎|美麻|八坂|常盤|穂高|豊科|北アルプス|仁科|鹿島槍|爺ヶ岳|黒部|青木湖|上田|東京|名古屋|大阪|県|市内|町内|村内|地区|駅|温泉|銀松苑|弐番館|壱番館|れんげ|ケアハウス|特養|老健|グループホーム|ショートステイ|デイサービス|施設|入所|別荘|旅行|実家|故郷|ふるさと|出身|地元/;
// ご家族へのお願い・注意・困りごと(「お過ごしください」「ご覧ください」のような、お・ご で始まる結びは除く)
var PHRASE_TONE_WORDS_ = /ください|下さい|ほしい|欲しい|困っ|困り|わがまま|迷惑|守って|叱|怒|文句|苦情|べき|しないで|やめて|止めて|ダメ|だめ|いけません|不満|心配|残念|機嫌が悪|不機嫌|トラブル|遅れ|助かります|大変でした|休みが続|欠席/;
var PHRASE_POLITE_REQUEST_ = /[おご][^。、\s]{1,6}(ください|下さい)/g;
// 止めすぎない言葉(11/17 5回目の点検): 「皆さんと」はお名前ではない。「今日一日」「もう一度」は数ではない
var PHRASE_GROUP_WORDS_ = /皆さん|皆さま|皆様|みなさん|みなさま/g;
var PHRASE_NOT_COUNT_ = /もう一度|(^|[^一二三四五六七八九十百千〇零壱弐参拾数何幾])一日/g;
// 「しっかり」系の強い言葉。体調に気がかりのある日に出ないよう、負荷の強い運動の日(strong)・組み合わせの日(mixed)の区分だけで使える
// (strong・mixed は、体調に気がかりのある日には other に変わる。Client.html notebookCommentContext)。画面でも同じ決まりで外す
var PHRASE_STRONG_WORDS_ = /しっかり|力強|ちからづよ|頑張|がんば|ガンバ|負荷|もっと|全力|精一杯|せいいっぱい|汗|ハード|きつ|激し|鍛え|追い込|限界|みっちり|ばっちり|ガンガン|バリバリ|張り切|はりき|最後まで|やり切|やりき|やり遂げ|達成|更新|ペースを上げ|ペースアップ|レベルアップ|増や|向上|強化|筋力|粘り強|思い切|思いっき|目いっぱい|めいっぱい|存分|精力的|ばりばり|元気いっぱい/;
var PHRASE_STRONG_STYLES_ = ['strong', 'mixed'];
var PHRASE_PURGE_FLAG_ = 'phrase-purge-'; // 古い候補を消すのは、連絡帳の保存では1日1回だけ(管理画面では毎回)

/** 文の形をそろえる(前後の空白・箇条書きの記号をとり、文の終わりに「。」) */
function normalizePhrase_(text) {
  var t = String(text == null ? '' : text).replace(/[\r\n\t]+/g, ' ').replace(/[ 　]+/g, ' ').trim();
  t = t.replace(/^[・\-－*＊•●○◯]+\s*/, '').trim();
  if (t && !/[。！？!?]$/.test(t)) t += '。';
  return t;
}

/** カタカナをひらがなにする(「ハナコ」と登録のふりがな「はなこ」を同じに見るため) */
function phraseHira_(s) {
  return String(s || '').replace(/[ァ-ヶ]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0x60); });
}

/**
 * 文例に使えない理由(使えるなら空)。names はお名前の一覧(利用者・職員)。
 * style を渡したときは、強い言葉(「しっかり」「頑張」など)の文を strong・mixed 以外の区分では使えなくする
 */
function notebookPhraseProblem_(text, names, style) {
  var t = String(text || '');
  if (!t) return '文が空です。';
  if (t.length < PHRASE_MIN_LEN_ || t.length > PHRASE_MAX_LEN_) return PHRASE_MIN_LEN_ + '〜' + PHRASE_MAX_LEN_ + '字の文だけ使えます。';
  if (/^[=+\-@']/.test(t)) return '先頭に記号(= + - @)は使えません。';
  var plain = t.split(PHRASE_EX_MARK_).join('');
  var hira = phraseHira_(plain);
  var plainNoGroup = plain.replace(PHRASE_GROUP_WORDS_, '');
  if (PHRASE_HONORIFIC_.test(plainNoGroup) || PHRASE_HONORIFIC_.test(phraseHira_(plainNoGroup))) return 'お名前・呼び名(〇〇様・〇〇さん・〇〇ばあ など)を含む文は使えません。';
  for (var i = 0; i < (names || []).length; i++) {
    if (names[i] && (plain.indexOf(names[i]) >= 0 || hira.indexOf(phraseHira_(names[i])) >= 0)) return 'お名前を含む文は使えません。';
  }
  if (/[0-9０-９]/.test(plain) || PHRASE_COUNT_WORDS_.test(plain.replace(PHRASE_NOT_COUNT_, '$1')) || PHRASE_KANA_COUNT_.test(hira)) return '数字を含む文は使えません。';
  if (PHRASE_AGE_WORDS_.test(plain)) return '年齢・生まれ年・お誕生日の言葉を含む文は使えません。';
  if (/[A-Za-zＡ-Ｚａ-ｚ]/.test(plain)) return '英字を含む文は使えません。';
  if (/[<>【】{}]/.test(plain)) return '記号(< > 【 】 { })は使えません(運動の名前の印「' + PHRASE_EX_MARK_ + '」だけ使えます)。';
  if (PHRASE_HEALTH_WORDS_.test(plain)) return '体調・お体・ご病気・通院などの言葉を含む文は使えません。';
  if (PHRASE_FAMILY_WORDS_.test(plain)) return 'ご家族・ご家庭・お仕事・お金や手続きのことを含む文は使えません。';
  if (PHRASE_PLACE_WORDS_.test(plain)) return '地名・施設名などを含む文は使えません。';
  if (PHRASE_TONE_WORDS_.test(plain.replace(PHRASE_POLITE_REQUEST_, ''))) return 'ご家族へのお願い・注意・困りごとの文は使えません。';
  if (style != null && PHRASE_STRONG_STYLES_.indexOf(String(style)) < 0 && PHRASE_STRONG_WORDS_.test(plain)) {
    return '「しっかり」「頑張」などの強い言葉の文は、負荷の強い運動の日・組み合わせの日の区分だけで使えます(体調に気がかりのある日に出ないように)。';
  }
  return '';
}

/** 利用者・職員のお名前(フルネーム・姓・名・ふりがな)。漢字1字の姓名も含める。かな1字は含めない */
function phraseNames_() {
  var out = [];
  function add(v) {
    var full = String(v || '').trim();
    if (!full) return;
    var parts = full.split(/[\s　・]+/).filter(String);
    [full, parts.join('')].concat(parts).forEach(function (p) {
      if (!p) return;
      if (p.length < 2 && !/[一-龥々]/.test(p)) return;
      if (out.indexOf(p) < 0) out.push(p);
    });
  }
  allUsers_().forEach(function (u) { add(u.name); add(u.kana); });
  allStaff_().forEach(function (s) { add(s.name); add(s.kana); });
  return out;
}

/** 文例のシート。create=true なら無ければ作る。見出しが変わっていたら止める */
function phraseSheet_(create) {
  var ss = getSs_();
  var sh = ss.getSheetByName(PHRASE_SHEET_NAME_);
  if (!sh) {
    if (!create) return null;
    sh = ss.insertSheet(PHRASE_SHEET_NAME_);
    ensureColumns_(sh, PHRASE_HEADERS_.length);
    sh.getRange(1, 1, 1, PHRASE_HEADERS_.length).setValues([PHRASE_HEADERS_]);
    sh.setFrozenRows(1);
    return sh;
  }
  var head = sh.getRange(1, 1, 1, PHRASE_HEADERS_.length).getValues()[0];
  for (var i = 0; i < PHRASE_HEADERS_.length; i++) {
    if (String(head[i]) !== PHRASE_HEADERS_[i]) {
      throw new Error('シート「' + PHRASE_SHEET_NAME_ + '」の列構成が変更されています(' + (i + 1) + '列目が「' + head[i] + '」)。列は並べ替えず、見出しを元に戻してください。');
    }
  }
  return sh;
}

function phraseRows_(sh) {
  var last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, PHRASE_HEADERS_.length).getValues().map(function (r, i) {
    return {
      row: i + 2, id: String(r[0]), style: String(r[1]), place: String(r[2]), text: String(r[3]), status: String(r[4]),
      count: Number(r[5]) || 1, firstDate: dateStr_(r[6]), lastDate: dateStr_(r[7]), decidedBy: String(r[8] || ''), decidedAt: String(r[9] || ''),
    };
  }).filter(function (p) { return p.id; });
}

function phraseCutoff_() {
  var d = new Date();
  d.setDate(d.getDate() - PHRASE_KEEP_DAYS_);
  return Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

/**
 * 最後に集まってから90日たった候補を消す(「使う」にした文は消さない)。呼び出し側でロック取得済み。
 * 続いた行はまとめて消す(1行ずつ消すと遅いため。11/17 4回目の点検)
 */
function purgeOldPhrases_(sh) {
  var cutoff = phraseCutoff_();
  var old = phraseRows_(sh).filter(function (p) { return p.status !== PHRASE_USE_ && p.lastDate && p.lastDate < cutoff; })
    .map(function (p) { return p.row; }).sort(function (a, b) { return b - a; });
  var i = 0;
  while (i < old.length) {
    var end = old[i], start = end;
    while (i + 1 < old.length && old[i + 1] === start - 1) { i += 1; start = old[i]; }
    sh.deleteRows(start, end - start + 1);
    i += 1;
  }
  return old.length;
}

function newPhraseId_() {
  return 'ph' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
}

/**
 * 連絡帳の保存のときに、職員が書き直した文を候補として集める。
 * list: [{ text }](画面が、自動の文章・前に保存した文章になかった文だけを送る)。style: その日の書き分け
 * 返すのは候補に入れた(または回数を足した)文の数。集めるのに失敗しても連絡帳の保存は止めない(呼び出し側で握る)
 */
function collectNotebookPhrases_(list, style) {
  if (!Array.isArray(list) || !list.length) return 0;
  style = PHRASE_STYLES_.indexOf(String(style)) >= 0 ? String(style) : 'other';
  var names = phraseNames_();
  var templates = allTemplates_().map(function (t) { return normalizePhrase_(t.text); });
  var picked = [];
  list.slice(0, 20).forEach(function (p) {
    if (picked.length >= PHRASE_PER_SAVE_) return;
    var text = normalizePhrase_(p && p.text);
    if (!text || notebookPhraseProblem_(text, names, style)) return;
    if (templates.indexOf(text) >= 0) return; // 定型文のボタンで入れた文は集めない
    if (picked.some(function (x) { return x.text === text; })) return;
    var place = text.indexOf(PHRASE_EX_MARK_) >= 0 || style === 'rest' ? '書き出し' : '締め';
    picked.push({ text: text, place: place });
  });
  if (!picked.length) return 0;
  // 職員の画面への保存の返事を待たせないよう、鍵は短く待つだけ。取れなければ今回は集めない(候補が1つ減るだけ。11/17 4回目の点検)
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1500)) return 0;
  try {
    var sh = phraseSheet_(true);
    // 古い候補を消すのは1日1回だけ(管理画面を開いたときは毎回消す)
    var cache = CacheService.getScriptCache();
    var flag = PHRASE_PURGE_FLAG_ + todayStr_();
    if (!cache.get(flag)) { cache.put(flag, '1', 21600); purgeOldPhrases_(sh); }
    var rows = phraseRows_(sh);
    var today = todayStr_();
    var candidates = rows.filter(function (p) { return p.status !== PHRASE_USE_; }).length;
    var done = 0;
    picked.forEach(function (p) {
      var same = rows.filter(function (r) { return r.text === p.text; })[0];
      if (same) {
        sh.getRange(same.row, 6, 1, 3).setNumberFormat('@').setValues([[String(same.count + 1), same.firstDate, today]]);
        same.count += 1;
        done += 1;
        return;
      }
      if (candidates >= PHRASE_MAX_CANDIDATES_) return; // 候補がたまりすぎたら、管理者が決めるまで増やさない
      var row = [newPhraseId_(), style, p.place, p.text, PHRASE_CANDIDATE_, '1', today, today, '', ''];
      sh.getRange(sh.getLastRow() + 1, 1, 1, row.length).setNumberFormat('@').setValues([row]);
      rows.push({ row: sh.getLastRow(), id: row[0], text: p.text, status: PHRASE_CANDIDATE_, count: 1, firstDate: today, lastDate: today });
      candidates += 1;
      done += 1;
    });
    return done;
  } finally {
    lock.releaseLock();
  }
}

/** 「使う」にした文例(起動時に画面へ渡す。シートがなければ空。読めなくても起動は止めない) */
function usedNotebookPhrases_() {
  try {
    var sh = phraseSheet_(false);
    if (!sh) return [];
    var used = phraseRows_(sh).filter(function (p) { return p.status === PHRASE_USE_ && p.text; });
    if (!used.length) return [];
    // シートを直接書き換えて「使う」にした文も、画面へ渡す前にもう一度確かめる(11/17 点検の注意。決まりに合わない文・区分・場所は渡さない)
    var names = phraseNames_();
    return used.filter(function (p) {
      return PHRASE_STYLES_.indexOf(p.style) >= 0 && PHRASE_PLACES_.indexOf(p.place) >= 0 && !notebookPhraseProblem_(p.text, names, p.style);
    }).map(function (p) { return { style: p.style, place: p.place, text: p.text }; });
  } catch (e) {
    return [];
  }
}

function phraseListForAdmin_(sh) {
  var rows = sh ? phraseRows_(sh) : [];
  rows.sort(function (a, b) {
    if ((a.status === PHRASE_USE_) !== (b.status === PHRASE_USE_)) return a.status === PHRASE_USE_ ? 1 : -1;
    if (a.count !== b.count) return b.count - a.count;
    return a.lastDate < b.lastDate ? 1 : a.lastDate > b.lastDate ? -1 : 0;
  });
  return rows.map(function (p) {
    return { id: p.id, style: p.style, place: p.place, text: p.text, status: p.status, count: p.count,
      firstDate: p.firstDate, lastDate: p.lastDate, decidedBy: p.decidedBy, decidedAt: p.decidedAt };
  });
}

/** 管理画面: 文例の一覧(候補が先、回数の多い順)。古い候補はここでも消す */
function apiAdminGetNotebookPhrases_() {
  var sh = phraseSheet_(false);
  if (!sh) return { phrases: [], used: [] };
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    purgeOldPhrases_(sh);
    return { phrases: phraseListForAdmin_(sh), used: usedNotebookPhrases_() };
  } finally {
    lock.releaseLock();
  }
}

/**
 * 管理画面: 文例を決める。
 * payload: { id, action: 'use'(使う・直して使う) | 'reject'(使わない) | 'stop'(使うのをやめる), text?, style?, place? }
 * 「直して使う」の文も、集めるときと同じ決まり(お名前・数字・体調の言葉など)で確かめる
 */
function apiAdminDecideNotebookPhrase_(payload) {
  payload = payload || {};
  var action = String(payload.action || '');
  if (['use', 'reject', 'stop'].indexOf(action) < 0) throw new Error('操作が正しくありません。');
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sh = phraseSheet_(false);
    if (!sh) throw new Error('文例が見つかりません。');
    var rows = phraseRows_(sh);
    var target = rows.filter(function (p) { return p.id === String(payload.id || ''); })[0];
    if (!target) throw new Error('文例が見つかりません。画面を開き直してください。');
    if (action === 'reject' || action === 'stop') {
      sh.deleteRows(target.row, 1);
    } else {
      var text = payload.text == null ? target.text : normalizePhrase_(payload.text);
      var style = payload.style == null ? target.style : String(payload.style);
      if (PHRASE_STYLES_.indexOf(style) < 0) throw new Error('区分が正しくありません。');
      // 区分を変えたときも、強い言葉の文は strong・mixed 以外では使えない(11/17 4回目の点検)
      var problem = notebookPhraseProblem_(text, phraseNames_(), style);
      if (problem) throw new Error(problem);
      var place = payload.place == null ? target.place : String(payload.place);
      if (PHRASE_PLACES_.indexOf(place) < 0) throw new Error('場所(書き出し・締め)が正しくありません。');
      var dup = rows.filter(function (p) { return p.id !== target.id && p.text === text && p.status === PHRASE_USE_; })[0];
      if (dup) {
        sh.deleteRows(target.row, 1); // 同じ文がすでに「使う」になっている
      } else {
        sh.getRange(target.row, 2, 1, 9).setNumberFormat('@').setValues([[style, place, text, PHRASE_USE_, String(target.count),
          target.firstDate, target.lastDate, currentStaffName_() || '管理者', todayStr_()]]);
      }
    }
    return { phrases: phraseListForAdmin_(sh), used: usedNotebookPhrases_() };
  } finally {
    lock.releaseLock();
  }
}

/**
 * 指定日に来所した全員分の連絡帳データ(写真つき)を返す。まとめて印刷する画面で使う。
 * 並び順は利用者マスタのふりがな順。
 */
function apiGetCommunicationBooks_(date) {
  var target = validDateStr_(date || todayStr_());
  var visited = {};
  checkinsOn_(target).forEach(function (c) { visited[c.userId] = true; });
  var users = allUsers_().filter(function (u) { return visited[u.id]; })
    .sort(function (a, b) { return (a.kana || a.name) < (b.kana || b.name) ? -1 : 1; });
  var entries = notebookEntries_(target, users.map(function (u) { return u.id; }), true);
  return {
    date: target,
    books: users.map(function (u) {
      var book = apiGetCommunicationBookCore_(u, target);
      book.entry = entries[u.id] || null;
      return book;
    }),
  };
}

/** 印刷した連絡帳を「連絡帳完了」にする(本日の進捗画面の記録漏れ確認と連動) */
function apiMarkNotebooksDone_(date, userIds) {
  var target = validDateStr_(date || todayStr_());
  var valid = {};
  allUsers_().forEach(function (u) { valid[u.id] = true; });
  var ids = (userIds || []).map(String).filter(function (id) { return valid[id]; }).slice(0, 80);
  if (!ids.length) return { ok: true };
  var stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd H:mm:ss');
  // 全員分を1回のロック・最小限の書き込みで更新する(1人ずつ保存すると他の職員の保存を長く待たせる)
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    // 入浴・食事の値を上書きで消さないよう、ほかの端末の保存を待ってから読み直す
    invalidateRequestRows_('dailyStatus');
    var existing = {};
    dailyStatusOn_(target).forEach(function (st) { existing[st.id] = st; });
    var sh = sheet_('dailyStatus');
    var last = sh.getLastRow();
    var rowById = {};
    if (last >= 2) {
      sh.getRange(2, 1, last - 1, 1).getValues().forEach(function (r, i) { rowById[String(r[0])] = i + 2; });
    }
    var appends = [];
    ids.forEach(function (userId) {
      var id = 'ds-' + target.replace(/-/g, '') + '-' + userId;
      var cur = existing[id] || {};
      if (cur.notebookDone) return;
      var row = [id, target, userId, !!cur.bathed, !!cur.mealDone, true, currentStaffName_(), stamp].map(String);
      if (rowById[id]) sh.getRange(rowById[id], 1, 1, row.length).setNumberFormat('@').setValues([row]);
      else appends.push(row);
    });
    if (appends.length) {
      sh.getRange(sh.getLastRow() + 1, 1, appends.length, appends[0].length).setNumberFormat('@').setValues(appends);
    }
    invalidateRequestRows_('dailyStatus');
  } finally {
    lock.releaseLock();
  }
  return { ok: true };
}

/** 利用者別実績(管理画面 1d) */
function apiGetUserResults_(userId, month) {
  var checkins = allCheckins_();
  var months = {};
  checkins.forEach(function (c) { months[c.date.slice(0, 7)] = true; });

  var vitalsAll = allVitals_()
    .filter(function (v) { return v.userId === userId; })
    .sort(function (a, b) {
      var ka = a.date + timeKey_(a.time);
      var kb = b.date + timeKey_(b.time);
      return ka < kb ? -1 : 1;
    });

  function inMonth(d) { return d.slice(0, 7) === month; }
  return {
    months: Object.keys(months).sort().reverse(),
    vitalsAll: vitalsAll,
    monthCheckins: checkins.filter(function (c) { return c.userId === userId && inMonth(c.date); }),
    monthVitals: vitalsAll.filter(function (v) { return inMonth(v.date); }),
    monthExercises: allRecords_().filter(function (e) { return e.userId === userId && inMonth(e.date); }),
    cognitiveRecords: allCognitive_()
      .filter(function (c) { return c.userId === userId; })
      .sort(function (a, b) { return (a.date + timeKey_(a.time)) < (b.date + timeKey_(b.time)) ? -1 : 1; }),
    // 評価記録(体力測定・HDS-R・MMSE)は全期間分。管理画面の一覧・CSV出力に使う
    assessments: allAssessments_()
      .filter(function (a) { return a.userId === userId; })
      .sort(function (a, b) { return a.date < b.date ? -1 : 1; }),
  };
}

/** 本日の記録一覧(管理画面) */
function apiGetTodayRecords_() {
  var today = todayStr_();
  return {
    checkins: apiGetTodayCheckins_(),
    vitals: vitalsOn_(today),
    records: recordsOn_(today),
    cognitiveRecords: cognitiveOn_(today),
    assessments: assessmentsOn_(today),
    // 記録メニューの上に出す個人目標(2026-11-16)。利用者の詳細と同じく、個別目標進捗の最新(シートの後ろの行)を使う
    goals: latestGoalsByUser_(),
  };
}

/** 利用者ごとの個別目標進捗の最新({ userId: { goal, updatedDate } })。ない方は入れない(画面は利用者マスタの個人目標を使う) */
function latestGoalsByUser_() {
  var out = {};
  allGoals_().forEach(function (g) { out[g.userId] = { goal: g.goal, updatedDate: g.updatedDate }; });
  return out;
}

/**
 * 当日ダッシュボード。来所者ごとに記録漏れ・生活状況・申し送りをまとめる。
 * 「記録完了」はバイタルと、運動/脳トレ/評価のいずれか1件がそろった状態。
 */
function apiGetCareDashboard_() {
  var today = todayStr_();
  var users = {};
  allUsers_().forEach(function (u) { users[u.id] = u; });
  var vitals = vitalsOn_(today);
  var records = recordsOn_(today);
  var cognitive = cognitiveOn_(today);
  var assessments = assessmentsOn_(today);
  var statusMap = {};
  dailyStatusOn_(today).forEach(function (s) { statusMap[s.userId] = s; });
  var allOpenHandoffs = allHandoffs_().filter(function (h) { return h.status === 'open'; });
  var openHandoffs = allOpenHandoffs.filter(function (h) {
    return h.status === 'open' && (!h.targetDate || h.targetDate <= today);
  });

  function countFor(list, userId) {
    return list.filter(function (x) { return x.userId === userId; }).length;
  }

  var rows = apiGetTodayCheckins_().map(function (c) {
    var u = users[c.userId];
    if (!u) return null;
    // 測った時刻でいちばん遅いものを最新にする(直した記録はシートの下に足されるため、行の順ではない。点検の指摘)
    var userVitals = vitals.filter(function (v) { return v.userId === u.id; })
      .sort(function (a, b) { return timeKey_(a.time) < timeKey_(b.time) ? -1 : timeKey_(a.time) > timeKey_(b.time) ? 1 : 0; });
    var latestVital = userVitals.length ? userVitals[userVitals.length - 1] : null;
    var exerciseCount = countFor(records, u.id);
    var cognitiveCount = countFor(cognitive, u.id);
    var assessmentCount = countFor(assessments, u.id);
    var activityDone = exerciseCount + cognitiveCount + assessmentCount > 0;
    var st = statusMap[u.id] || { bathed: false, mealDone: false, notebookDone: false };
    var missing = [];
    if (!latestVital) missing.push('バイタル');
    if (!activityDone) missing.push('活動記録');
    if (!st.notebookDone) missing.push('連絡帳');
    return {
      user: u, checkin: c, vital: latestVital,
      exerciseCount: exerciseCount, cognitiveCount: cognitiveCount, assessmentCount: assessmentCount,
      recordComplete: !!latestVital && activityDone, missing: missing,
      status: st,
      handoffs: openHandoffs.filter(function (h) { return h.userId === u.id; }),
    };
  }).filter(Boolean).sort(function (a, b) {
    return userSortKey_(a.user) < userSortKey_(b.user) ? -1 : 1;
  });

  return {
    date: today, rows: rows,
    openHandoffs: allOpenHandoffs.sort(function (a, b) { return a.targetDate < b.targetDate ? -1 : 1; }),
    summary: {
      checkedIn: rows.length,
      recordComplete: rows.filter(function (r) { return r.recordComplete; }).length,
      notebookDone: rows.filter(function (r) { return r.status.notebookDone; }).length,
      alerts: rows.filter(function (r) { return r.vital && r.vital.flagged; }).length,
    },
  };
}

/** 入浴・食事・連絡帳の完了状態を当日分へ上書き保存する。 */
function apiSaveDailyStatus_(payload) {
  var userId = String(payload.userId || '');
  if (!allUsers_().some(function (u) { return u.id === userId; })) throw new Error('利用者が見つかりません。');
  var date = validDateStr_(payload.date || todayStr_());
  var id = 'ds-' + date.replace(/-/g, '') + '-' + userId;
  var existing = dailyStatusOn_(date).filter(function (s) { return s.id === id; })[0] || {};
  function picked(key) { return Object.prototype.hasOwnProperty.call(payload, key) ? !!payload[key] : !!existing[key]; }
  var row = [id, date, userId, picked('bathed'), picked('mealDone'), picked('notebookDone'),
    currentStaffName_(), Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd H:mm:ss')];
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    // 入浴・食事・連絡帳の印を付けるときだけ確かめる(印を外すのは取り消したあとでもできる。2026-11-25)
    if (row[3] || row[4] || row[5]) assertCheckinNotCancelled_(userId, date);
    var sh = sheet_('dailyStatus');
    var idx = findRowById_(sh, id);
    if (idx < 0) appendRowNoLock_('dailyStatus', row);
    else {
      sh.getRange(idx, 1, 1, row.length).setNumberFormat('@').setValues([row.map(String)]);
      invalidateRequestRows_('dailyStatus');
    }
  } finally {
    lock.releaseLock();
  }
  return toDailyStatus_(row);
}

/** 前回来所日の入力を、各記録画面のコピー元として返す。 */
function apiGetPreviousRecordSet_(userId) {
  if (!allUsers_().some(function (u) { return u.id === userId; })) throw new Error('利用者が見つかりません。');
  var today = todayStr_();
  var vitals = allVitals_().filter(function (v) { return v.userId === userId && v.date < today; })
    .sort(function (a, b) { return (a.date + timeKey_(a.time)) < (b.date + timeKey_(b.time)) ? -1 : 1; });
  var exercises = allRecords_().filter(function (r) { return r.userId === userId && r.date < today; });
  var lastExerciseDate = '';
  exercises.forEach(function (r) { if (r.date > lastExerciseDate) lastExerciseDate = r.date; });
  var cognitive = allCognitive_().filter(function (r) { return r.userId === userId && r.date < today; })
    .sort(function (a, b) { return (a.date + timeKey_(a.time)) < (b.date + timeKey_(b.time)) ? -1 : 1; });
  return {
    vital: vitals.length ? vitals[vitals.length - 1] : null,
    exercises: exercises.filter(function (r) { return r.date === lastExerciseDate; })
      .sort(exerciseOrder_),
    exerciseDate: lastExerciseDate,
    cognitive: cognitive.length ? cognitive[cognitive.length - 1] : null,
    // 前回の脳トレの日の記録すべて(2026-11-25 手書きメモの「前回やった内容や様子」)
    cognitiveSet: cognitive.length ? cognitive.filter(function (r) { return r.date === cognitive[cognitive.length - 1].date; }) : [],
  };
}

/** 申し送りを登録する。 */
function apiSaveHandoff_(payload) {
  var userId = String(payload.userId || '');
  if (!allUsers_().some(function (u) { return u.id === userId; })) throw new Error('利用者が見つかりません。');
  var rec = {
    id: newId_(), createdDate: todayStr_(), targetDate: validDateStr_(payload.targetDate || todayStr_()),
    userId: userId, category: safeText_(payload.category || '次回確認', 30),
    text: safeText_(payload.text, 300), status: 'open', createdBy: currentStaffName_(),
    completedAt: '', completedBy: '',
  };
  if (!rec.text) throw new Error('申し送り内容を入力してください。');
  appendRow_('handoffs', [rec.id, rec.createdDate, rec.targetDate, rec.userId, rec.category,
    rec.text, rec.status, rec.createdBy, '', '']);
  return rec;
}

/** 申し送りを完了にする。 */
function apiCompleteHandoff_(id) {
  var sh = sheet_('handoffs');
  var idx = findRowById_(sh, id);
  if (idx < 0) throw new Error('申し送りが見つかりません。');
  var completedAt = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd H:mm:ss');
  sh.getRange(idx, 7, 1, 4).setNumberFormat('@')
    .setValues([['done', String(sh.getRange(idx, 8).getDisplayValue()), completedAt, currentStaffName_()]]);
  invalidateRequestRows_('handoffs');
  return { id: String(id), status: 'done', completedAt: completedAt };
}

/** 個別目標を新規登録または進捗更新する。 */
function apiSaveGoalProgress_(payload) {
  var userId = String(payload.userId || '');
  var user = allUsers_().filter(function (u) { return u.id === userId; })[0];
  if (!user) throw new Error('利用者が見つかりません。');
  var progress = Number(payload.progress);
  if (!isFinite(progress) || progress < 0 || progress > 100) throw new Error('達成度は0〜100で入力してください。');
  var allowed = ['継続', '達成', '見直し', '中止'];
  var status = allowed.indexOf(String(payload.status)) >= 0 ? String(payload.status) : '継続';
  var sourceId = String(payload.id || '').trim();
  var old = allGoals_().filter(function (g) { return g.id === sourceId; })[0];
  var id = newId_(); // 更新のたびに履歴を残し、達成度の経時変化を追えるようにする
  var row = [id, userId, safeText_(payload.goal || (old && old.goal) || user.goal, 500),
    (old && old.startDate) || todayStr_(), payload.deadline || (old && old.deadline) || '', status,
    progress, safeText_(payload.note, 500), todayStr_(), currentStaffName_()];
  if (!row[2]) throw new Error('目標を入力してください。');
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    appendRowNoLock_('goals', row);
  } finally {
    lock.releaseLock();
  }
  return toGoal_(row);
}

function apiAdminSaveTemplate_(payload) {
  var allowed = ['vital', 'exercise', 'cognitive', 'notebook', 'handoff'];
  var kind = String(payload.kind || '');
  if (allowed.indexOf(kind) < 0) throw new Error('定型文の種類が正しくありません。');
  var text = safeText_(payload.text, 300);
  if (!text) throw new Error('定型文を入力してください。');
  var id = String(payload.id || '').trim() || ('tpl' + Date.now().toString(36));
  var row = [id, kind, text, payload.active === false ? 'false' : 'true'];
  var sh = sheet_('templates');
  var idx = findRowById_(sh, id);
  if (idx < 0) appendRow_('templates', row);
  else {
    sh.getRange(idx, 1, 1, 4).setNumberFormat('@').setValues([row]);
    invalidateRequestRows_('templates');
  }
  return { templates: allTemplates_() };
}

function apiAdminDeleteTemplate_(id) {
  var sh = sheet_('templates');
  var idx = findRowById_(sh, id);
  if (idx < 0) throw new Error('定型文が見つかりません。');
  sh.deleteRow(idx);
  invalidateRequestRows_('templates');
  return { templates: allTemplates_() };
}

/** 家族・ケアマネ向けの個人月次報告書データ。 */
function apiGetMonthlyIndividual_(userId, month) {
  var user = allUsers_().filter(function (u) { return u.id === userId; })[0];
  if (!user) throw new Error('利用者が見つかりません。');
  var result = apiGetUserResults_(userId, month);
  var cognitive = result.cognitiveRecords.filter(function (r) { return r.date.slice(0, 7) === month; });
  var assessments = result.assessments.filter(function (r) { return r.date.slice(0, 7) === month; });
  return {
    user: user, month: month,
    checkins: result.monthCheckins, vitals: result.monthVitals, exercises: result.monthExercises,
    cognitiveRecords: cognitive, assessments: assessments,
    goals: allGoals_().filter(function (g) { return g.userId === userId; }).reverse(),
    handoffs: allHandoffs_().filter(function (h) { return h.userId === userId && h.createdDate.slice(0, 7) === month; }),
  };
}

/** 月次レポート(管理画面) */
function apiGetMonthly_(month) {
  var checkins = allCheckins_();
  var months = {};
  checkins.forEach(function (c) { months[c.date.slice(0, 7)] = true; });
  function inMonth(d) { return d.slice(0, 7) === month; }
  return {
    months: Object.keys(months).sort().reverse(),
    checkins: checkins.filter(function (c) { return inMonth(c.date); }),
    vitals: allVitals_().filter(function (v) { return inMonth(v.date); }),
    records: allRecords_().filter(function (e) { return inMonth(e.date); }),
  };
}

// ---------------------------------------------------------------- デモ環境(2026-11-04)
// 現場の職員が操作を試すための、本番とは別の Apps Script・スプレッドシートで動くときだけ使う。
// デモの条件(すべて満たすときだけ):
//   1) デモ用の Apps Script にだけ置くファイル Demo.gs(../kinoukunren-demo/、本番のフォルダには置かない)があり DEMO_BUILD = true
//   2) シートIDの設定(SPREADSHEET_ID)がない  3) つながっているスプレッドシートの名前に「デモ」が入っている
// 本番では 1) で必ず止まるので、デモとして動くことはない(スプレッドシートにも触れない)。
// デモでは初回に架空の職員・利用者・記録を自動で入れる。実在の方の情報は入れない。

var DEMO_SEED_PROP = 'DEMO_SEEDED';
var IS_DEMO_MEMO_ = null;

function isDemoEnvironment_() {
  if (IS_DEMO_MEMO_ !== null) return IS_DEMO_MEMO_;
  IS_DEMO_MEMO_ = false;
  if (typeof DEMO_BUILD === 'undefined' || DEMO_BUILD !== true) return false;
  try {
    if (scriptProp_('SPREADSHEET_ID')) return false;
    var ss = SpreadsheetApp.getActive();
    IS_DEMO_MEMO_ = !!ss && String(ss.getName()).indexOf('デモ') !== -1;
  } catch (e) {
    IS_DEMO_MEMO_ = false;
  }
  return IS_DEMO_MEMO_;
}

/** 画面が本番用かデモ用かを送ってきたら、つながった先と同じか確かめる(取り違えて相手のデータに書かない) */
function requireSameEnvironment_(env) {
  if (!env) return; // env を送らない古い画面はそのまま通す
  var server = isDemoEnvironment_() ? 'demo' : 'production';
  if (String(env) === server) return;
  throw new Error(server === 'demo'
    ? 'この画面は本番用です。デモにはつなげません。'
    : 'デモの画面が本番につながろうとしたため止めました。デモ用のリンクから開き直してください。');
}

// 架空の職員(デモ用の番号。本番では使わない)
var DEMO_STAFF = [
  ['sdemo1', '職員デモ', 'しょくいんでも', '介護職員', 'staff', '1111'],
  ['sdemo3', '管理者デモ', 'かんりしゃでも', '管理者', 'admin', '3333'],
];
// 架空の利用者10名(ID は d01〜d10)。並び: ID・氏名・年齢・介護度・利用曜日・ふりがな・個人目標・既往歴・運動の注意
var DEMO_USERS = [
  ['d01', '山田 花子', 84, '要介護1', '月/木', 'やまだ はなこ', '屋内を安全に歩き、買い物に行けるようにする', '変形性膝関節症(右)、高血圧症', '右膝に痛みが出たら負荷を軽くする'],
  ['d02', '佐藤 一郎', 79, '要支援2', '月/水', 'さとう いちろう', '散歩を毎日続けられる体力をつける', '高血圧症', ''],
  ['d03', '鈴木 美智子', 88, '要介護2', '火/金', 'すずき みちこ', '立ち上がりを安定させる', '腰部脊柱管狭窄症', '腰をひねる運動は控える'],
  ['d04', '高橋 健二', 76, '要支援1', '水/土', 'たかはし けんじ', '畑仕事を続ける', '糖尿病(内服)', '運動前に体調を確認する'],
  ['d05', '田中 和子', 82, '要介護1', '月/木', 'たなか かずこ', '転ばずに過ごす', '骨粗しょう症', 'ふらつき時は休憩'],
  ['d06', '伊藤 正男', 85, '要介護3', '火/金', 'いとう まさお', '車いすから自分で移れるようにする', '脳梗塞後遺症(左片まひ)', '左手足に無理な力をかけない'],
  ['d07', '渡辺 幸子', 80, '要支援2', '月/水', 'わたなべ さちこ', '友人と旅行に行く', '特になし', ''],
  ['d08', '小林 秀夫', 87, '要介護2', '水/土', 'こばやし ひでお', '食事を自分で続ける', 'パーキンソン病', 'すくみ足に注意'],
  ['d09', '加藤 春江', 78, '要支援1', '火/金', 'かとう はるえ', '体力を保つ', '高脂血症', ''],
  ['d10', '中村 茂', 83, '要介護1', '月/木', 'なかむら しげる', '階段の上り下りを続ける', '慢性心不全', '息切れに注意'],
];

var DEMO_SEEDING_ = false;

/** デモのスプレッドシートだけ、初回に架空の職員・利用者・記録を入れる(本番では何もしない) */
function seedDemoEnvironment_() {
  if (DEMO_SEEDING_ || !isDemoEnvironment_() || scriptProp_(DEMO_SEED_PROP)) return;
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  DEMO_SEEDING_ = true;
  try {
    var props = PropertiesService.getScriptProperties();
    if (props.getProperty(DEMO_SEED_PROP)) return;
    invalidateRequestRows_('users');
    invalidateRequestRows_('staff');
    // デモは空のスプレッドシートから始める。架空以外の利用者が入っていたら止める(本番の写しを使わせない)
    var demoIds = DEMO_USERS.map(function (u) { return u[0]; });
    var existing = rows_('users').map(function (r) { return String(r[0]); }).filter(String);
    if (existing.some(function (id) { return demoIds.indexOf(id) < 0; })) {
      throw new Error('デモのスプレッドシートに架空ではない利用者が入っています。デモは空のスプレッドシートから作り直してください。');
    }
    if (!rows_('staff').length) {
      appendRowsNoLock_('staff', DEMO_STAFF.map(function (s) {
        var salt = Utilities.getUuid();
        return [s[0], s[1], s[2], s[3], s[4], hashPin_(s[0], s[5], salt), 'true', salt, '1'];
      }));
    }
    // 実施した運動は現場の一覧にそろえる
    applyFieldExerciseList_(sheet_('exercises'));
    if (!existing.length) seedDemoRecords_();
    setScriptProp_(DEMO_SEED_PROP, new Date().toISOString());
  } finally {
    DEMO_SEEDING_ = false;
    lock.releaseLock();
  }
}

function appendRowsNoLock_(key, rows) {
  if (!rows.length) return;
  var sh = sheet_(key);
  var width = HEADERS[key].length;
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, width).setNumberFormat('@')
    .setValues(rows.map(function (r) {
      var out = r.map(function (v) { return v == null ? '' : String(v); });
      while (out.length < width) out.push('');
      return out.slice(0, width);
    }));
  invalidateRequestRows_(key);
  if (key === 'users' || key === 'exercises') CacheService.getScriptCache().remove('master-v4-' + key);
}

/** 架空の利用者と、グラフ・連絡帳を試せる程度の過去の記録・本日の記録を入れる */
function seedDemoRecords_() {
  appendRowsNoLock_('users', DEMO_USERS.map(function (u) {
    return [u[0], u[1], u[2], u[3], u[4], '', 'GSU:' + u[0], u[5], u[6], u[7], u[8], ''];
  }));
  var exByName = {};
  rows_('exercises').map(toExercise_).forEach(function (e) { exByName[e.name] = e.id; });
  function exId(name) { return exByName[name] || 'prep'; }
  var tz = Session.getScriptTimeZone();
  function day(offset) {
    var d = new Date();
    d.setDate(d.getDate() - offset);
    return Utilities.formatDate(d, tz, 'yyyy-MM-dd');
  }
  var checkins = [], vitals = [], records = [], cognitive = [], assessments = [];
  var staffName = '職員デモ';
  var seq = 0;
  function id(prefix) { seq += 1; return prefix + Date.now().toString(36) + ('00' + seq).slice(-3); }

  // 過去の来所(グラフ・前回値・前回コピー用)。山田さんは右膝の痛みの記録あり(連絡帳の言葉の見本)
  var pastPlan = [
    ['d01', [32, 28, 25, 21, 18, 14, 11, 7, 4], [128, 74, 70, '36.4', 97]],
    ['d02', [30, 23, 16, 9, 2], [136, 80, 72, '36.2', 98]],
    ['d05', [29, 22, 15, 8, 1], [122, 70, 68, '36.5', 96]],
    ['d10', [31, 24, 17, 10, 3], [118, 68, 76, '36.3', 95]],
  ];
  pastPlan.forEach(function (p) {
    p[1].forEach(function (offset, i) {
      var date = day(offset);
      var wobble = (i % 3) - 1;
      checkins.push([id('c'), date, '9:0' + (i % 6), p[0], '15:30', '施設送迎', staffName]);
      vitals.push([id('v'), date, '9:1' + (i % 6), p[0], p[2][0] + wobble * 4, p[2][1] + wobble * 2, p[2][2] + wobble,
        (Number(p[2][3]) + wobble * 0.1).toFixed(1), p[2][4], '', 'false', '', i === 2 && p[0] === 'd01' ? '右膝の痛みあり' : '', staffName]);
      records.push([id('r'), date, '9:30', p[0], 'prep', '15分', '', '', staffName]);
      records.push([id('r'), date, '9:45', p[0], exId('歩行練習'), '実施', '', i === 2 && p[0] === 'd01' ? '右膝の痛みあるため、負荷量軽めに運動行いました' : '', staffName]);
      records.push([id('r'), date, '10:00', p[0], exId(i % 2 ? 'ボール運動' : 'ペダル運動'), '実施', '', '', staffName]);
      records.push([id('r'), date, '10:15', p[0], exId('ストレッチ'), '実施', '', '', staffName]);
      if (i % 2 === 0) cognitive.push([id('g'), date, '10:40', p[0], '計算プリント', '集中して取り組まれました。', staffName, '15', String(14 + i), '問']);
    });
  });
  assessments.push([id('a'), day(28), 'd01', '体力測定', '12.8秒', '', staffName, 'TUG(立ち上がり歩行)']);
  assessments.push([id('a'), day(7), 'd01', '体力測定', '12.1秒', '前回より0.7秒短縮。', staffName, 'TUG(立ち上がり歩行)']);
  assessments.push([id('a'), day(7), 'd01', '体力測定', '18.5kg', '', staffName, '握力(右)']);
  assessments.push([id('a'), day(7), 'd01', '体力測定', '17.0kg', '', staffName, '握力(左)']);

  // 本日: 4名が来所済み。山田さんは1回目のバイタルと運動を記録済み(2回目のバイタルは体温なしで保存できる)
  var today = todayStr_();
  [['d01', '8:58'], ['d02', '9:05'], ['d05', '9:12'], ['d10', '9:20']].forEach(function (c) {
    checkins.push([id('c'), today, c[1], c[0], '', '', staffName]);
  });
  vitals.push([id('v'), today, '9:10', 'd01', 142, 82, 74, '36.6', 97, '', 'false', '', '体調良好。右膝の痛みあり', staffName]);
  records.push([id('r'), today, '9:30', 'd01', 'prep', '15分', '', '', staffName]);
  records.push([id('r'), today, '9:45', 'd01', exId('歩行練習'), '実施', '', '右膝の痛みあるため、負荷量軽めに運動行いました', staffName]);
  records.push([id('r'), today, '10:00', 'd01', exId('ペダル運動'), '実施', '', '意欲高い', staffName]);
  vitals.push([id('v'), today, '9:25', 'd02', 134, 78, 70, '36.3', 98, '', 'false', '', '体調良好', staffName]);

  appendRowsNoLock_('checkins', checkins);
  appendRowsNoLock_('vitals', vitals);
  appendRowsNoLock_('records', records);
  appendRowsNoLock_('cognitive', cognitive);
  appendRowsNoLock_('assessments', assessments);
}

// ---------------------------------------------------------------- 見本データの削除(2026-11-12)
// 2026-11-12 原山さん「デモデータが残っているので消して」。本番には、最初の動作確認(setupWithDemoData)で入れた
// 見本の利用者 u01〜u12 と、その方々に職員が試しに付けた記録、試しに作った職員「テスト」が残っていた。
// 了承を得た範囲(見本の12名・その記録・職員「テスト」)だけを、反映後の最初の通信で1回だけ消す。
// - 見本の12名は ID と氏名(seedData_ と同じ)が両方一致したときだけ消す。1人でも違えば何も消さない
// - 記録は「利用者ID」の列が見本の12名のものだけ消す。実在の利用者の記録・種目や定型文などの設定には触れない
// - 職員は ID・氏名・権限がすべて一致したときだけ消す
// - 結果はスクリプトプロパティ SAMPLE_DATA_REMOVED_20261112 に残し、2回目からは何もしない(失敗しても繰り返さない)
// - デモ環境では何もしない
var SAMPLE_PURGE_PROP_ = 'SAMPLE_DATA_REMOVED_20261112';
var SAMPLE_USER_NAMES_ = {
  u01: '田中 花子', u02: '佐藤 一郎', u03: '鈴木 良子', u04: '高橋 正夫', u05: '伊藤 幸子', u06: '渡辺 茂',
  u07: '山本 静江', u08: '中村 勝', u09: '小林 富美', u10: '加藤 秀雄', u11: '吉田 春江', u12: '佐々木 実',
};
var SAMPLE_STAFF_ = { id: 'smv4rajdk', name: 'テスト', role: 'staff' };
// 「利用者ID」の列を持つ記録のシート。見出しが「利用者ID」でなければ何も消さずに止める
var SAMPLE_RECORD_SHEETS_ = ['checkins', 'vitals', 'records', 'cognitive', 'assessments', 'dailyStatus', 'handoffs', 'goals', 'notebooks'];

function removeSampleDataOnce_() {
  if (scriptProp_(SAMPLE_PURGE_PROP_) || isDemoEnvironment_()) return;
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return; // ほかの保存中なら次の通信で行う
  try {
    if (PropertiesService.getScriptProperties().getProperty(SAMPLE_PURGE_PROP_)) return;
    var result;
    try {
      result = removeSampleData_();
    } catch (e) {
      result = { error: String((e && e.message) || e) };
    }
    result.at = new Date().toISOString();
    setScriptProp_(SAMPLE_PURGE_PROP_, JSON.stringify(result));
    Logger.log('見本データの削除: ' + JSON.stringify(result));
  } finally {
    lock.releaseLock();
  }
}

/** シートの行(1始まりの行番号)を下からまとめて消す。シートの行を全部消すとエラーになるため、足りなければ空行を足す */
function deleteRowNumbers_(sh, rowNumbers) {
  if (!rowNumbers.length) return 0;
  var rows = rowNumbers.slice().sort(function (a, b) { return b - a; });
  if (sh.getMaxRows() <= rows[0]) sh.insertRowsAfter(sh.getMaxRows(), 1);
  var i = 0;
  while (i < rows.length) {
    var end = rows[i], start = end;
    while (i + 1 < rows.length && rows[i + 1] === start - 1) { i++; start--; }
    sh.deleteRows(start, end - start + 1);
    i++;
  }
  return rows.length;
}

function removeSampleData_() {
  var result = { users: 0, staff: 0, records: {} };
  var ids = Object.keys(SAMPLE_USER_NAMES_);
  // 1) 見本の利用者: ID と氏名が両方一致するか確かめる(1人でも違えば何も消さない)
  var shU = sheet_('users');
  var lastU = shU.getLastRow();
  var userRows = [];
  if (lastU >= 2) {
    var head = shU.getRange(1, 1, 1, 2).getValues()[0];
    if (String(head[0]) !== 'ID' || String(head[1]) !== '氏名') return { skipped: '利用者マスタの列の並びが想定と違うため止めました' };
    var vals = shU.getRange(2, 1, lastU - 1, 2).getValues();
    for (var r = 0; r < vals.length; r++) {
      var id = String(vals[r][0]).trim();
      if (!Object.prototype.hasOwnProperty.call(SAMPLE_USER_NAMES_, id)) continue;
      if (String(vals[r][1]).replace(/[\s　]+/g, ' ').trim() !== SAMPLE_USER_NAMES_[id]) {
        return { skipped: id + ' の氏名が見本と違うため、何も消さずに止めました' };
      }
      userRows.push(r + 2);
    }
  }
  // 2) 記録: 先に全シートの列を確かめて消す行を決めてから消す(途中で止まって一部だけ消えることを防ぐ)
  var plan = [];
  SAMPLE_RECORD_SHEETS_.forEach(function (key) {
    var col = HEADERS[key].indexOf('利用者ID') + 1;
    var sh = sheet_(key);
    var last = sh.getLastRow();
    if (col < 1 || last < 2) return;
    if (String(sh.getRange(1, col).getValue()) !== '利用者ID') throw new Error(SHEETS[key] + ' の列の並びが想定と違うため止めました');
    var rows = [];
    sh.getRange(2, col, last - 1, 1).getValues().forEach(function (v, i) {
      if (ids.indexOf(String(v[0]).trim()) >= 0) rows.push(i + 2);
    });
    if (rows.length) plan.push({ key: key, sh: sh, rows: rows });
  });
  plan.forEach(function (p) {
    result.records[p.key] = deleteRowNumbers_(p.sh, p.rows);
    invalidateRequestRows_(p.key);
  });
  result.users = deleteRowNumbers_(shU, userRows);
  invalidateRequestRows_('users');
  CacheService.getScriptCache().remove('master-v4-users');
  // 3) 試しに作った職員「テスト」: ID・氏名・権限がすべて一致したときだけ
  var shS = sheet_('staff');
  var lastS = shS.getLastRow();
  if (lastS >= 2) {
    var sv = shS.getRange(2, 1, lastS - 1, 5).getValues();
    for (var k = 0; k < sv.length; k++) {
      if (String(sv[k][0]).trim() === SAMPLE_STAFF_.id && String(sv[k][1]).trim() === SAMPLE_STAFF_.name &&
          String(sv[k][4]).trim() === SAMPLE_STAFF_.role) {
        result.staff = deleteRowNumbers_(shS, [k + 2]);
        break;
      }
    }
  }
  invalidateRequestRows_('staff');
  return result;
}

// ---------------------------------------------------------------- セットアップ

/**
 * 初回セットアップ: シート作成のみ(本番運用向け。エディタから一度実行)。
 * デモデータ込みで試したい場合は setupWithDemoData() を実行する。
 */
function setup() {
  return setup_(false);
}

/** シート作成+デモデータ投入(動作確認用) */
function setupWithDemoData() {
  return setup_(true);
}

function setup_(withDemo) {
  var ss = SpreadsheetApp.getActive();
  if (!ss) {
    var props = PropertiesService.getScriptProperties();
    var id = props.getProperty('SPREADSHEET_ID');
    if (id) {
      ss = SpreadsheetApp.openById(id);
    } else {
      ss = SpreadsheetApp.create('機能訓練記録DB(銀松苑)');
      props.setProperty('SPREADSHEET_ID', ss.getId());
    }
  }

  Object.keys(SHEETS).forEach(function (key) {
    var name = SHEETS[key];
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    ensureColumns_(sh, HEADERS[key].length);
    if (sh.getLastRow() === 0) {
      // 日付・時刻が Date 型に自動変換されないよう全列テキスト書式にする
      sh.getRange(1, 1, sh.getMaxRows(), HEADERS[key].length).setNumberFormat('@');
      sh.getRange(1, 1, 1, HEADERS[key].length).setValues([HEADERS[key]])
        .setFontWeight('bold').setBackground('#E3F1E1');
      sh.setFrozenRows(1);
    } else {
      // 既存シートの列追加マイグレーション(例: 利用者マスタの「ふりがな」)
      sh.getRange(1, 1, sh.getMaxRows(), HEADERS[key].length).setNumberFormat('@');
      sh.getRange(1, 1, 1, HEADERS[key].length).setValues([HEADERS[key]])
        .setFontWeight('bold').setBackground('#E3F1E1');
    }
  });

  var def = ss.getSheetByName('シート1') || ss.getSheetByName('Sheet1');
  if (def && ss.getSheets().length > Object.keys(SHEETS).length) ss.deleteSheet(def);

  // 施設コードが未設定なら既定値を入れる(配布リンクの ?c= に付ける合言葉)
  var props2 = PropertiesService.getScriptProperties();
  if (!props2.getProperty('FACILITY_CODE')) {
    props2.setProperty('FACILITY_CODE', 'ginshoen');
    Logger.log('施設コードを設定しました: ginshoen(配布リンクの末尾に ?c=ginshoen を付けてください)');
  }

  // 端末ペアリング用のADMIN_PINが未設定・弱い場合は強い乱数に入れ替える(ログに一度だけ表示)
  var curPin = props2.getProperty('ADMIN_PIN') || '';
  if (!isStrongAdminPin_(curPin)) {
    var newPin = randomDigits_(10);
    props2.setProperty('ADMIN_PIN', newPin);
    Logger.log('端末ペアリング用PINを再設定しました: ' + newPin + '(このログでしか表示されません)');
  }

  // 初回のみ管理者アカウントを作成(PINは実行ログに表示される)
  var seededPin = seedFirstAdmin_();
  // デモ投入は明示実行時のみ+利用者マスタが空の場合に限る(本番データへの混入防止)
  if (withDemo && sheet_('users').getLastRow() < 2) seedData_();
  if (seededPin) {
    Logger.log('★ 最初のログイン: 氏名「管理者」/ PIN ' + seededPin);
  }
  Logger.log('セットアップ完了: ' + ss.getUrl());
  return ss.getUrl();
}

function seedData_() {
  var exercises = [
    ['ergo', 'エルゴメーター', 'エルゴ', '実施時間', '10分,15分,20分', 'GSE:ergo'],
    ['walk', '平行棒内歩行', '歩行', '実施量', '3往復,5往復,7往復', 'GSE:walk'],
    ['legpress', 'レッグプレス', 'レッグプレス', '実施回数', '10回×2,15回×2,20回×2', 'GSE:legpress'],
    ['ball', 'ボール体操', 'ボール体操', '実施時間', '10分,15分,20分', 'GSE:ball'],
    ['band', 'セラバンド', 'セラバンド', '実施回数', '10回,15回,20回', 'GSE:band'],
  ];
  var users = [
    ['u01', '田中 花子', 82, '要介護2', '月/木', 'walk,legpress,ball,ergo', 'たなか はなこ'],
    ['u02', '佐藤 一郎', 78, '要支援1', '月/水', 'walk,ergo,band', 'さとう いちろう'],
    ['u03', '鈴木 良子', 85, '要介護1', '月/金', 'walk,ball,band', 'すずき よしこ'],
    ['u04', '高橋 正夫', 80, '要介護3', '月/木', 'walk,legpress,ergo', 'たかはし まさお'],
    ['u05', '伊藤 幸子', 76, '要支援2', '月/水', 'ergo,ball,band', 'いとう さちこ'],
    ['u06', '渡辺 茂', 88, '要介護2', '月/金', 'walk,ball', 'わたなべ しげる'],
    ['u07', '山本 静江', 79, '要介護1', '月/木', 'walk,legpress,band', 'やまもと しずえ'],
    ['u08', '中村 勝', 83, '要支援1', '月/水', 'ergo,walk', 'なかむら まさる'],
    ['u09', '小林 富美', 81, '要介護2', '月/金', 'ball,band,walk', 'こばやし ふみ'],
    ['u10', '加藤 秀雄', 77, '要支援2', '月/木', 'ergo,legpress', 'かとう ひでお'],
    ['u11', '吉田 春江', 86, '要介護3', '月/水', 'walk,ball', 'よしだ はるえ'],
    ['u12', '佐々木 実', 74, '要支援1', '月/金', 'ergo,band,walk', 'ささき みのる'],
  ];

  var shEx = sheet_('exercises');
  exercises.forEach(function (r) { shEx.appendRow(r.map(String)); });
  var shUsers = sheet_('users');
  users.forEach(function (r) {
    var goal = r[0] === 'u01' ? '屋内を安全に歩き、日常生活の活動量を保つ' : '体力を維持し、安全に在宅生活を続ける';
    var history = r[0] === 'u01' ? '高血圧、変形性膝関節症' : '';
    var precautions = r[0] === 'u01' ? '左膝の痛みに注意。疼痛時は歩行負荷を調整する' : '';
    shUsers.appendRow([r[0], r[1], String(r[2]), r[3], r[4], r[5], 'GSU:' + r[0], r[6] || '', goal, history, precautions]);
  });

  // 田中花子: 過去7回分の履歴(グラフ・前回値参照用)
  var tz = Session.getScriptTimeZone();
  var dates = [];
  var d = new Date();
  d.setDate(d.getDate() - 3);
  var gap3 = false;
  while (dates.length < 7) {
    dates.push(Utilities.formatDate(d, tz, 'yyyy-MM-dd'));
    d.setDate(d.getDate() - (gap3 ? 3 : 4));
    gap3 = !gap3;
  }
  var hist = [
    [128, 74, 70, 36.2, 97, 52.5, '9:08', [['walk', '5往復', '意欲高い。'], ['ball', '15分', ''], ['ergo', '15分', '']]],
    [121, 72, 68, 36.3, 98, 52.4, '9:15', [['walk', '5往復', '左膝の痛み訴えなし。'], ['band', '15回', ''], ['ergo', '10分', '']]],
    [130, 75, 71, 36.4, 97, 52.6, '9:10', [['walk', '3往復', ''], ['legpress', '15回×2', 'フォーム良好。'], ['ergo', '15分', '']]],
    [125, 72, 68, 36.3, 97, 52.7, '9:12', [['walk', '5往復', ''], ['ball', '10分', ''], ['ergo', '15分', 'ペース安定。']]],
    [131, 76, 72, 36.5, 96, 52.8, '9:06', [['walk', '5往復', ''], ['legpress', '10回×2', ''], ['ergo', '10分', '']]],
    [124, 73, 69, 36.2, 98, 52.9, '9:14', [['walk', '3往復', '疲労の訴えあり、負荷軽め。'], ['band', '10回', ''], ['ergo', '10分', '']]],
    [129, 74, 71, 36.4, 97, 53.0, '9:09', [['walk', '5往復', ''], ['ball', '15分', ''], ['ergo', '15分', '']]],
  ];
  var shC = sheet_('checkins');
  var shV = sheet_('vitals');
  var shR = sheet_('records');
  var shCog = sheet_('cognitive');
  var shAss = sheet_('assessments');

  // 本日の来所状況デモ: 8名チェックイン済(デザインモックアップ準拠)
  var today = todayStr_();
  [['u02', '9:05'], ['u04', '8:58'], ['u05', '9:02'], ['u07', '9:15'],
   ['u08', '9:18'], ['u10', '9:03'], ['u11', '9:09'], ['u12', '9:20']].forEach(function (c) {
    shC.appendRow([newId_(), today, c[1], c[0]]);
  });
  // 佐藤一郎は本日バイタル測定・歩行1種目まで実施済(記録一覧のデモ用)
  shV.appendRow([newId_(), today, '9:12', 'u02', '118', '70', '66', '36.1', '98', '61.2', 'false', '']);
  shR.appendRow([newId_(), today, '9:35', 'u02', 'walk', '5往復', 'ふつう', '']);
  shCog.appendRow([newId_(), today, '10:20', 'u02', '計算プリント', '20問中18問正解。集中して取り組まれた。']);
  shAss.appendRow([newId_(), dates[0], 'u01', 'HDS-R', '24/30点', '見当識は良好。遅延再生で減点あり。']);
  shAss.appendRow([newId_(), dates[0], 'u01', '体力測定', 'TUG 13.2秒', '前回より0.8秒短縮。']);

  dates.forEach(function (date, i) {
    var h = hist[i];
    shC.appendRow([newId_(), date, h[6], 'u01']);
    shV.appendRow([newId_(), date, h[6], 'u01', String(h[0]), String(h[1]), String(h[2]), String(h[3]), String(h[4]), String(h[5]), 'false', '']);
    var hour = 9;
    var min = 40;
    h[7].forEach(function (m) {
      shR.appendRow([newId_(), date, hour + ':' + ('0' + min).slice(-2), 'u01', m[0], m[1], 'ふつう', m[2]]);
      min += 25;
      if (min >= 60) { min -= 60; hour += 1; }
    });
  });
}
