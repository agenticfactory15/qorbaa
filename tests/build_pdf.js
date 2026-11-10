// Builds the phone-sized PDF: intro pages, a divider per feature group, and one page per screen.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const D = __dirname;
const SCREENS = require('./screens.json');
const META = require('./shots/meta.json');
const OUTPDF = process.argv[2];
const AR = n => String(n).replace(/[0-9]/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);

const GROUPS = {
  1: ['البداية والخط الزمني', 'باب الدخول وقبول الدعوات، والصفحة التي يعود إليها المستخدم كل يوم، وتنبيهات قليلة مفيدة.'],
  2: ['الأخبار والتواصل والوصل', 'كل خبر يتحول إلى فعل: تهنئة، واتصال، وزيارة. وخطوة لطيفة لوصل من انقطع.'],
  3: ['الشجرة والإضافة', 'شجرة كبيرة سهلة التصفح، والإضافة من أي اسم فيها مع دعوة صاحبه للانضمام.'],
  4: ['العائلة والقبيلة والوفاء', 'معرفة موثّقة بالمصادر عن العائلة والقبيلة، ووفاء لمن رحلوا.'],
  5: ['الروزنامة والكبار والسفر', 'لا تفوتك مناسبة، ولا كبير في العائلة، ولا قريب في مدينة تزورها أو مجلس تحضره.'],
  6: ['الإحسان والتمكين', 'نُظهر الحاجة ونستر صاحبها، والمساهمة والطلب بسرّية عبر الصندوق العائلي وأمينه.'],
  7: ['الخصوصية', 'خصوصية المرأة والطفل أساس في التطبيق، لا إضافة لاحقة.']
};

const fontCss = ['ibm-plex-sans-arabic/400', 'ibm-plex-sans-arabic/500', 'ibm-plex-sans-arabic/600', 'ibm-plex-sans-arabic/700', 'reem-kufi/500', 'reem-kufi/700', 'amiri/400', 'amiri/700']
  .map(f => `<link rel="stylesheet" href="file://${path.join(D, 'node_modules/@fontsource', f)}.css">`).join('\n');

const logo = (s, c1 = '#C49A4A', c2 = '#1C5953') => `<svg width="${s}" height="${s}" viewBox="0 0 54 54" fill="none"><circle cx="27" cy="27" r="25" stroke="${c1}" stroke-width="2"/><circle cx="27" cy="27" r="16" stroke="${c2}" stroke-width="2.4"/><circle cx="27" cy="27" r="6" fill="${c2}"/></svg>`;

let pages = [];
const total = () => pages.length;

// ---------- intro pages ----------
pages.push(`<section class="page cover">
  <div class="ring r1"></div><div class="ring r2"></div><div class="ring r3"></div>
  <div class="cv">
    ${logo(84)}
    <h1 class="brand">قُربى</h1>
    <p class="tag">صِل رحمك… بخطوة اليوم</p>
    <p class="verse">﴿وَاتَّقُوا اللَّهَ الَّذِي تَسَاءَلُونَ بِهِ وَالْأَرْحَامَ ۚ إِنَّ اللَّهَ كَانَ عَلَيْكُمْ رَقِيبًا﴾</p>
    <p class="src">سورة النساء: ١</p>
  </div>
  <div class="cvfoot"><b>تصوّر الإصدار الجديد</b><br>الفكرة، والأهداف، والخصائص، وشاشات التطبيق<br><span>نوفمبر ٢٠٢٦</span></div>
</section>`);

pages.push(`<section class="page">
  <div class="kicker">الفكرة</div>
  <h2 class="big">من «من أقاربي؟»<br>إلى «من أصل اليوم، وكيف؟»</h2>
  <p class="lead">تطبيقات شجرة العائلة المعهودة تُفتح مرة بدافع الفضول ثم تُنسى. وقروبات الواتساب تتزاحم فيها النقاشات حتى تضيع البشارات والتعازي.</p>
  <p class="lead"><b>قُربى</b> يجعل الشجرة أساساً لا غاية: يعرّفك بأقاربك من كل الجهات، ويجمع أخبارهم في مكان واحد، ثم يقترح عليك فعلاً حقيقياً: اتصالاً، أو زيارة، أو تهنئة، أو عوناً مستوراً.</p>
  <div class="hadith"><p>«مَنْ سَرَّهُ أَنْ يُبْسَطَ لَهُ فِي رِزْقِهِ، أَوْ يُنْسَأَ لَهُ فِي أَثَرِهِ، فَلْيَصِلْ رَحِمَهُ»</p><span>متفق عليه</span></div>
  <div class="circlebox">
    <div class="cbt">دائرتي من كل الجهات</div>
    <div class="cbg"><span>الوالدان</span><span>الإخوة</span><span>الأعمام والعمّات</span><span>الأخوال والخالات</span><span class="g">الأصهار</span><span class="g">الرضاع</span></div>
    <p>لا يجمعهم قروب واحد، لكنهم جميعاً في دائرتك.</p>
  </div>
</section>`);

const goals = [
  ['معرفة الرحم', 'أن يعرف كل فرد أقاربه من جهة الأب والأم والأصهار والرضاع، ومسار القرابة بالأسماء.'],
  ['أخبار في مكان واحد', 'أن تصله بشاراتهم ومناسباتهم وتعازيهم مرتبة، لا تضيع في زحام القروبات.'],
  ['من الخبر إلى الفعل', 'أن يتحول كل خبر إلى اتصال أو زيارة أو تهنئة، وأن تُقترح أفكار للصلة.'],
  ['إحسان مستور', 'أن يُعان القريب المحتاج بكرامة وستر، عبر صندوق الأسرة وأمينه.'],
  ['ذاكرة ووفاء', 'أن تُحفظ سِيَر من رحلوا ومحاسنهم، ويُوصل أهل ودّهم.'],
  ['خصوصية وأمان', 'أن تُصان خصوصية المرأة والطفل، فلا يرى ولا يتواصل إلا من أُذن له.']
];
pages.push(`<section class="page">
  <div class="kicker">الأهداف</div>
  <h2 class="big">ستة أهداف</h2>
  <div class="goals">${goals.map((g, i) => `<div class="goal"><span class="gn">${AR(i + 1)}</span><div><b>${g[0]}</b><p>${g[1]}</p></div></div>`).join('')}</div>
  <div class="measure"><b>مقياس النجاح</b><br>عدد الاتصالات والزيارات التي بادر بها المستخدم، لا مدة بقائه في التطبيق.</div>
</section>`);

const rows = [
  ['الغاية', 'معرفة النسب', 'التواصل الجماعي', 'الصلة الفعلية'],
  ['النطاق', 'سلالة واحدة', 'عائلة لكل قروب', 'دائرتي من كل الجهات'],
  ['الاستخدام', 'مرة بدافع الفضول', 'يومي لكنه مزدحم', 'متجدد وهادف'],
  ['الأخبار', 'لا توجد', 'تضيع بين النقاشات', 'خط زمني والتهاني تحتها'],
  ['العلاقة', 'أسماء على فروع', 'جماعة بلا تمييز', 'لكل قريب سياق وذاكرة'],
  ['الإحسان', 'لا يوجد', 'حرج وعلنية', 'مستور عبر الصندوق'],
  ['النتيجة', '«عرفت»', '«قرأت»', '«اتصلت وزرت»']
];
pages.push(`<section class="page">
  <div class="kicker">ما الجديد؟</div>
  <h2 class="big">مقارنة سريعة</h2>
  <table class="cmp"><thead><tr><th></th><th>تطبيقات الشجرة</th><th>قروب الواتساب</th><th class="q">قُربى</th></tr></thead>
  <tbody>${rows.map(r => `<tr><th>${r[0]}</th><td>${r[1]}</td><td>${r[2]}</td><td class="q">${r[3]}</td></tr>`).join('')}</tbody></table>
  <p class="lead" style="margin-top:22px">قُربى لا ينافس الواتساب بل يعمل معه: كل خبر أو دعوة تُشارك في الواتساب ببطاقة، والرد عليها يعيد الناس إلى التطبيق.</p>
</section>`);

// map page (page numbers filled after layout)
const mapIndex = pages.length;
pages.push('MAP');

// ---------- groups and screens ----------
const groupStart = {};
const screenPage = {};
let lastGroup = 0;
SCREENS.forEach((s, i) => {
  if (s.group !== lastGroup) {
    lastGroup = s.group;
    const g = GROUPS[s.group];
    const list = SCREENS.filter(x => x.group === s.group);
    groupStart[s.group] = pages.length + 1;
    pages.push(`<section class="page divider">
      <div class="ring r1"></div><div class="ring r2"></div>
      <div class="dnum">${AR(s.group)}</div>
      <h2 class="dt">${g[0]}</h2>
      <p class="dd">${g[1]}</p>
      <ol class="dl">${list.map(x => `<li>${x.title}</li>`).join('')}</ol>
      <div class="swipe">مرّر للصفحة التالية ←</div>
    </section>`);
  }
  const m = META[s.file];
  const next = SCREENS[i + 1];
  const sc = 334 / 390;
  let pointer = '', caption;
  if (s.target && m.t && next) {
    const t = m.t, pad = 6;
    const L = (t.x - pad) * sc, T = (t.y - pad) * sc, W = (t.w + pad * 2) * sc, H = (t.h + pad * 2) * sc;
    const below = T + H + 50 < 844 * sc;
    const handTop = below ? T + H - 6 : T - 46, handLeft = Math.min(L + W / 2 - 4, 286);
    pointer = `<div class="ptr" style="left:${L}px;top:${T}px;width:${W}px;height:${H}px"></div>
      <svg class="hand" style="left:${handLeft}px;top:${handTop}px;${below ? '' : 'transform:rotate(180deg)'}" width="46" height="52" viewBox="0 0 24 28"><path d="M9 2.5a1.8 1.8 0 0 1 3.6 0V11l.2-.1a1.8 1.8 0 0 1 3.4.9v.4a1.8 1.8 0 0 1 3.3 1v1.5a7 7 0 0 1-.4 2.5l-1.6 4.6A3.5 3.5 0 0 1 14.2 24H11a3.5 3.5 0 0 1-2.9-1.5L4 16.4a1.9 1.9 0 0 1 2.8-2.4L9 15.8z" fill="#fff" stroke="#E8762B" stroke-width="1.4" stroke-linejoin="round"/></svg>`;
    caption = `<div class="cap"><span class="ci">${AR(1)}</span><div>اضغط «<b>${s.target}</b>»<br><small>للانتقال إلى: ${next.title}</small></div></div>`;
  } else if (next) {
    caption = `<div class="cap alt"><div>التالي: <b>${next.title}</b><br><small>يُفتح ${s.how || ''}</small></div></div>`;
  } else {
    caption = `<div class="cap alt"><div><b>نهاية الجولة في الشاشات</b><br><small>مرّر للصفحة الأخيرة: الخطوات التالية</small></div></div>`;
  }
  screenPage[s.file] = pages.length + 1;
  pages.push(`<section class="page scr">
    <div class="top"><span class="gchip">${AR(s.group)} · ${GROUPS[s.group][0]}</span><span class="pn">PAGENUM</span></div>
    <h2 class="st">${s.title}</h2>
    <ul class="bl">${s.bullets.map(b => `<li>${b}</li>`).join('')}</ul>
    <div class="phone"><div class="scrn"><img src="file://${path.join(D, 'shots', s.file.replace('.dc.html', '.jpg'))}">${pointer}</div></div>
    ${m.more ? '<div class="more">↓ للشاشة تكملة بالتمرير داخل التطبيق</div>' : '<div class="more" style="visibility:hidden">.</div>'}
    ${caption}
  </section>`);
});

pages.push(`<section class="page">
  <div class="kicker">الخطوات التالية</div>
  <h2 class="big">جرّب قبل أن تبني</h2>
  <div class="goals">
    <div class="goal"><span class="gn">${AR(1)}</span><div><b>تجربة مع ٣–٥ عائلات</b><p>لمدة ٤–٦ أسابيع، بنموذج بسيط أو رسائل واتساب تُرسل يدوياً.</p></div></div>
    <div class="goal"><span class="gn">${AR(2)}</span><div><b>قياس شيء واحد</b><p>هل زادت الاتصالات والزيارات فعلاً؟</p></div></div>
    <div class="goal"><span class="gn">${AR(3)}</span><div><b>الإطلاق عبر مجالس العائلات وصناديقها</b><p>تنضم العائلة كاملة دفعة واحدة، فلا يجد المستخدم تطبيقاً فارغاً.</p></div></div>
    <div class="goal"><span class="gn">${AR(4)}</span><div><b>إصدار أول مركّز</b><p>الشجرة، والخط الزمني، والأخبار، والروزنامة، والدعوات؛ ثم الإحسان والقبيلة والذاكرة.</p></div></div>
  </div>
  <div class="end">${logo(56)}<p class="brand2">قُربى</p><p>سأكون لك خير معين في صلة رحمك</p></div>
</section>`);

// map page now that page numbers are known
pages[mapIndex] = `<section class="page">
  <div class="kicker">محتوى الملف</div>
  <h2 class="big">مجموعات الخصائص</h2>
  <div class="map">${Object.keys(GROUPS).map(k => `<div class="mg"><span class="gn">${AR(k)}</span><div style="flex:1"><b>${GROUPS[k][0]}</b><p>${SCREENS.filter(x => x.group == k).map(x => x.title).join(' · ')}</p></div><span class="mp">ص ${AR(groupStart[k])}</span></div>`).join('')}</div>
  <p class="hint">كل شاشة في صفحة مستقلة، وعليها مؤشر برتقالي للزر الذي يُضغط للانتقال إلى الشاشة التالية.</p>
</section>`;

pages = pages.map((p, i) => p.replace('PAGENUM', AR(i + 1) + ' / ' + AR(pages.length)));

const css = `
@page { size: 540px 1170px; margin: 0; }
* { box-sizing: border-box; }
body { margin: 0; font-family: 'IBM Plex Sans Arabic', sans-serif; color: #1E2622; background: #F7F2E9; }
.page { width: 540px; height: 1170px; position: relative; overflow: hidden; page-break-after: always; background: #F7F2E9; padding: 56px 40px; direction: rtl; }
.kicker { display: inline-block; font-size: 15px; font-weight: 700; color: #7A5A1E; background: #F4EBD8; border-radius: 999px; padding: 4px 16px; }
.big { font-size: 38px; line-height: 1.45; margin: 18px 0 22px; font-weight: 700; }
.lead { font-size: 19px; line-height: 2; color: #2E3833; margin: 0 0 16px; }
.cover { background: #1C5953; color: #fff; display: flex; flex-direction: column; justify-content: space-between; padding: 80px 44px 70px; }
.ring { position: absolute; border-radius: 50%; border: 1.5px solid rgba(255,255,255,.14); }
.cover .r1 { width: 620px; height: 620px; left: -300px; top: -220px; } .cover .r2 { width: 420px; height: 420px; left: -200px; top: -120px; } .cover .r3 { width: 300px; height: 300px; right: -120px; bottom: -80px; border-color: rgba(196,154,74,.35); }
.cv { position: relative; margin-top: 140px; }
.cv svg circle:first-child { stroke: #C49A4A; } .cv svg circle:nth-child(2) { stroke: #fff; } .cv svg circle:nth-child(3) { fill: #fff; }
.brand { font-family: 'Reem Kufi', sans-serif; font-size: 120px; line-height: 1.1; margin: 16px 0 0; }
.tag { font-size: 28px; font-weight: 600; color: #E8D9B5; margin: 4px 0 50px; }
.verse { font-family: 'Amiri', serif; font-size: 30px; line-height: 1.9; margin: 0; }
.src { font-size: 15px; color: #CFE1DC; margin: 6px 0 0; }
.cvfoot { position: relative; font-size: 18px; line-height: 1.9; color: #E6F0ED; border-top: 1px solid rgba(255,255,255,.25); padding-top: 22px; }
.cvfoot b { font-size: 24px; color: #fff; } .cvfoot span { color: #CFE1DC; font-size: 15px; }
.hadith { background: #FFFCF6; border: 1px solid #E8DFD0; border-radius: 22px; padding: 22px; text-align: center; margin: 26px 0; }
.hadith p { font-family: 'Amiri', serif; font-size: 25px; line-height: 1.85; color: #7A5A1E; margin: 0; } .hadith span { font-size: 14px; color: #5C6661; }
.circlebox { background: #1C5953; color: #fff; border-radius: 22px; padding: 22px; }
.cbt { font-size: 20px; font-weight: 700; margin-bottom: 14px; }
.cbg { display: flex; flex-wrap: wrap; gap: 8px; } .cbg span { background: rgba(255,255,255,.14); border-radius: 999px; padding: 6px 14px; font-size: 16px; } .cbg .g { background: #C49A4A; }
.circlebox p { margin: 14px 0 0; font-size: 16px; color: #CFE1DC; }
.goals { display: flex; flex-direction: column; gap: 14px; }
.goal { display: flex; gap: 16px; background: #FFFCF6; border: 1px solid #E8DFD0; border-radius: 20px; padding: 18px; align-items: flex-start; }
.gn { width: 42px; height: 42px; border-radius: 14px; background: #1C5953; color: #fff; font-weight: 700; font-size: 20px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.goal b, .mg b { font-size: 20px; } .goal p, .mg p { margin: 4px 0 0; font-size: 16px; line-height: 1.75; color: #3E4843; }
.measure { margin-top: 22px; background: #F4EBD8; border-radius: 20px; padding: 18px 20px; font-size: 17px; line-height: 1.8; color: #4A3A18; } .measure b { font-size: 19px; }
.cmp { width: 100%; border-collapse: separate; border-spacing: 0; background: #FFFCF6; border: 1px solid #E8DFD0; border-radius: 20px; overflow: hidden; font-size: 16px; }
.cmp th, .cmp td { padding: 14px 10px; text-align: start; border-bottom: 1px solid #EDE5D6; line-height: 1.5; vertical-align: top; }
.cmp thead th { font-size: 15px; color: #5C6661; background: #F2ECE0; } .cmp tbody th { font-size: 15px; color: #7A5A1E; width: 84px; }
.cmp .q { background: #E1ECE8; color: #1C5953; font-weight: 700; } .cmp thead .q { background: #1C5953; color: #fff; }
.cmp tr:last-child th, .cmp tr:last-child td { border-bottom: 0; }
.map { display: flex; flex-direction: column; gap: 12px; }
.mg { display: flex; gap: 14px; align-items: center; background: #FFFCF6; border: 1px solid #E8DFD0; border-radius: 18px; padding: 14px 16px; }
.mg p { font-size: 14px; } .mp { font-size: 14px; color: #1C5953; font-weight: 700; white-space: nowrap; }
.hint { margin-top: 20px; font-size: 16px; line-height: 1.8; color: #5C6661; text-align: center; }
.divider { background: #1C5953; color: #fff; display: flex; flex-direction: column; justify-content: center; padding: 60px 48px; }
.divider .r1 { width: 560px; height: 560px; left: -280px; top: -200px; } .divider .r2 { width: 360px; height: 360px; right: -160px; bottom: -120px; border-color: rgba(196,154,74,.35); }
.dnum { font-family: 'Reem Kufi', sans-serif; font-size: 150px; line-height: 1; color: #C49A4A; position: relative; }
.dt { font-size: 46px; line-height: 1.4; margin: 10px 0 14px; position: relative; }
.dd { font-size: 21px; line-height: 1.9; color: #E6F0ED; margin: 0 0 30px; position: relative; }
.dl { list-style-type: arabic-indic; margin: 0; padding: 0 30px 0 0; font-size: 21px; line-height: 2.1; color: #fff; position: relative; } .dl li::marker { color: #C49A4A; font-weight: 700; }
.swipe { position: absolute; bottom: 60px; left: 48px; right: 48px; text-align: center; font-size: 16px; color: #CFE1DC; }
.scr { padding: 30px 30px 26px; display: flex; flex-direction: column; }
.top { display: flex; justify-content: space-between; align-items: center; }
.gchip { font-size: 14px; font-weight: 700; color: #1C5953; background: #E1ECE8; border-radius: 999px; padding: 5px 14px; }
.pn { font-size: 14px; color: #5C6661; }
.st { font-size: 31px; margin: 12px 0 8px; line-height: 1.35; }
.bl { margin: 0 0 14px; padding: 0 22px 0 0; font-size: 16px; line-height: 1.75; color: #2E3833; } .bl li { margin-bottom: 3px; } .bl li::marker { color: #C49A4A; }
.phone { align-self: center; padding: 8px; background: #1E2622; border-radius: 46px; box-shadow: 0 14px 40px rgba(30,38,34,.25); }
.scrn { position: relative; width: 334px; height: ${(844 * 334 / 390).toFixed(1)}px; border-radius: 38px; overflow: hidden; background: #fff; }
.scrn img { width: 334px; display: block; }
.ptr { position: absolute; border: 3.5px solid #E8762B; border-radius: 14px; box-shadow: 0 0 0 6px rgba(232,118,43,.28); }
.hand { position: absolute; filter: drop-shadow(0 3px 4px rgba(0,0,0,.3)); }
.more { text-align: center; font-size: 12px; color: #5C6661; margin: 8px 0 0; }
.cap { margin-top: auto; display: flex; gap: 12px; align-items: center; background: #1C5953; color: #fff; border-radius: 20px; padding: 12px 18px; font-size: 18px; line-height: 1.5; }
.cap small { font-size: 14px; color: #CFE1DC; } .cap b { color: #F6C99A; }
.ci { width: 34px; height: 34px; border-radius: 50%; background: #E8762B; display: flex; align-items: center; justify-content: center; font-weight: 700; flex-shrink: 0; }
.cap.alt { background: #F4EBD8; color: #4A3A18; } .cap.alt b { color: #1E2622; } .cap.alt small { color: #5C6661; }
.end { margin-top: 40px; text-align: center; } .brand2 { font-family: 'Reem Kufi', sans-serif; font-size: 46px; color: #1C5953; margin: 6px 0 0; } .end p:last-child { font-size: 18px; color: #7A5A1E; margin: 4px 0 0; }
`;

const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">${fontCss}<style>${css}</style></head><body>${pages.join('\n')}</body></html>`;
fs.writeFileSync(path.join(D, 'doc.html'), html);

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--allow-file-access-from-files'] });
  const page = await browser.newPage();
  await page.goto('file://' + path.join(D, 'doc.html'));
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  await page.pdf({ path: OUTPDF, width: '540px', height: '1170px', printBackground: true });
  await browser.close();
  console.log('pages', pages.length);
})();
