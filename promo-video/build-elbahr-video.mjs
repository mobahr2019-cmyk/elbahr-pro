import dns from 'node:dns';
dns.setDefaultResultOrder('ipv4first');
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import ffmpegPath from 'ffmpeg-static';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { generateActivationKey } from '../src/utils/licensing.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_DIR = path.join(__dirname, 'elbahr_build');
const SCREENS_DIR = path.join(BASE_DIR, 'screens');
const AUDIO_DIR = path.join(BASE_DIR, 'audio');
const WAV_DIR = path.join(BASE_DIR, 'wav');
const FRAMES_DIR = path.join(BASE_DIR, 'frames');
const OUT_MP4 = path.join(__dirname, 'ElBahrPro-Reels-AR.mp4');
const APP_URL = 'http://localhost:5173/';

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
];
const CHROME_PATH = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!CHROME_PATH) throw new Error('Chrome/Edge executable not found');

for (const d of [SCREENS_DIR, AUDIO_DIR, WAV_DIR, FRAMES_DIR]) {
  fs.mkdirSync(d, { recursive: true });
}

// 10 crisp, natural spoken Egyptian Arabic scenes — ONE smooth continuous voice take per scene (zero choppy cuts!)
// Voice: ar-EG-SalmaNeural (natural Egyptian colloquial female presenter, normal natural speed, lossless WAV mastering)
const VOICE_NAME = 'ar-EG-SalmaNeural';

const SCENES = [
  {
    id: '01_activation',
    screenFile: '01_activation.png',
    audience: 'للعميل والمدير',
    title: 'البحر برو لحسابات محلات الموبايلات',
    spoken: 'لو عندك محل موبايلات وصيانة، برنامج البحر برو هيلمّلك كل حسابات محلك في مكان واحد، وبكود تفعيل خاص لكل جهاز عشان شغلك يفضل في أمان.',
    caption: 'لو عندك محل موبايلات وصيانة، <span>البحر برو</span> هيلمّلك كل حسابات محلك في مكان واحد وبكود تفعيل آمن.'
  },
  {
    id: '02_auth',
    screenFile: '02_auth.png',
    audience: 'للمدير والموظف',
    title: 'مزامنة أونلاين على أي شبكة',
    spoken: 'بتعمل حساب واحد بس وتفتحه على كمبيوتر المحل وموبايلك، وحتى لو أنت بره وعلى داتا الموبايل، هتشوف كل حركة بتتعمل لحظة بلحظة.',
    caption: 'حساب واحد على <span>الكمبيوتر والموبايل</span> — حتى لو على داتا الموبايل، بتابع كل حركة لحظة بلحظة.'
  },
  {
    id: '03_home',
    screenFile: '03_home.png',
    audience: 'للمدير',
    title: 'كل أرقام محلك قدام عينك',
    spoken: 'من الشاشة الرئيسية، المدير بيشوف دخل ومصروف وصافي اليوم، والفلوس اللي في الخزن والبنوك، وهدف الشهر، وتقدر تخفي المبالغ بضغطة واحدة.',
    caption: 'المدير بيشوف <span>دخل ومصروف وصافي اليوم</span> والخزن والبنوك وهدف الشهر، مع زرار إخفاء المبالغ.'
  },
  {
    id: '04_maintenance',
    screenFile: '04_maintenance.png',
    audience: 'للموظف',
    title: 'تسجيل كل جهاز داخل الصيانة',
    spoken: 'الموظف في الوردية بيسجّل كل جهاز صيانة داخل المحل بالماركة والموديل والعطل وقطع الغيار وحالة الجهاز، عشان ولا جنيه يضيع.',
    caption: '<span>الموظف</span> بيسجّل كل جهاز صيانة بالماركة والموديل والعطل وتكلفة قطع الغيار عشان مفيش جنيه يضيع.'
  },
  {
    id: '05_pos',
    screenFile: '05_pos.png',
    audience: 'للموظف',
    title: 'نقطة بيع سريعة وخصم تلقائي',
    spoken: 'وفي البيع، نقطة البيع بتعمل الفاتورة بسطور وتخصم البضاعة من المخزن لوحدها، سواء البيع كاش للخزنة أو آجل على حساب العميل.',
    caption: '<span>نقطة البيع</span> بتخصم الأصناف من المخزن لوحدها، سواء البيع <span>كاش أو آجل</span> وباسم الموظف.'
  },
  {
    id: '06_inventory',
    screenFile: '06_inventory.png',
    audience: 'للموظف والمدير',
    title: 'بضاعة المحل والتوالف',
    spoken: 'في بضاعة المحل بتعرف المتبقي من كل صنف وقيمة بضاعتك بسعر الشراء وسعر البيع، والتوالف بتتخصم لوحدها من غير ما تلخبط الخزنة.',
    caption: 'جرد كامل وقيمة البضاعة <span>بسعر الشراء والبيع</span>، والتوالف بتتسجل لوحدها من غير ما تأثر على الخزنة.'
  },
  {
    id: '07_vaults',
    screenFile: '07_vaults.png',
    audience: 'للمدير والموظف',
    title: 'الخزنة والبنوك بحماية كاملة',
    spoken: 'عندك خزنة الكاش وفودافون كاش والبنوك، تعمل إيداع وسحب وتحويل بينهم، وكمان البرنامج بيمنع أي سحب أكبر من رصيد الخزنة.',
    caption: '<span>خزنة الكاش والمحافظ والبنوك</span> مع تحويل بينهم، وحماية تمنع السحب أكبر من رصيد الخزنة.'
  },
  {
    id: '08_debts',
    screenFile: '08_debts.png',
    audience: 'للمدير والموظف',
    title: 'العملاء والموردين والموظفين',
    spoken: 'لكل عميل ومورد دفتر حساب كامل فيه الرصيد والقبض والسداد، وتقدر تبدّل وردية الموظفين بضغطة عشان تتابع شغل كل موظف.',
    caption: 'دفتر مستقل لكل <span>عميل ومورد</span> بالقبض والسداد، وتبديل <span>وردية الموظف</span> بضغطة واحدة.'
  },
  {
    id: '09_reports',
    screenFile: '09_reports.png',
    audience: 'للمدير',
    title: 'التقرير الشهري وتقفيل اليوم',
    spoken: 'في التقرير الشهري بتشوف صافي الربح وأكتر الخدمات طلباً وأداء الموظفين، وآخر اليوم بتقفل اليوم عشان الحركات تتحفظ وتتحمي من التعديل.',
    caption: '<span>تقرير شهري كامل</span> بأكتر الخدمات والموظفين، و<span>تقفيل يوم</span> بيحفظ الحركات ويحميها من التعديل.'
  },
  {
    id: '10_zakat',
    screenFile: '10_zakat.png',
    audience: 'للعميل والمدير',
    title: 'الزكاة التلقائية وتواصل معانا',
    spoken: 'وكمان فيه حاسبة زكاة تلقائية على فلوسك وبضاعتك وديونك. اطلب البحر برو دلوقتي من المهندس محمد البحر على واتساب، زيرو مية، متين وخمسين، تسعة وسبعين، سبعين.',
    caption: '<span>حاسبة زكاة تلقائية</span> • اطلب <span>البحر برو</span> الآن من م. محمد البحر — واتساب: <span dir="ltr">01002507970</span>'
  }
];

function buildDemoShopState() {
  const today = new Date();
  const y = today.getFullYear();
  const m = String(today.getMonth() + 1).padStart(2, '0');
  const d = String(today.getDate()).padStart(2, '0');
  const dateKey = `${y}-${m}-${d}`;
  const monthKey = `${y}-${m}`;
  const now = today.toISOString();

  return {
    version: 1,
    updatedAt: Date.now(),
    account: { username: 'nour_mobile', cloud: true, createdAt: now },
    settings: {
      shopName: 'محل النور للموبايلات',
      ownerTitle: 'البحر برو',
      currency: 'ج.م',
      theme: 'dark-gold',
      hideAmounts: false,
      monthlyGoal: 35000,
      goldPricePerGram: 4100
    },
    vaults: [
      { id: 'v_cash_main', name: 'خزنة المحل الرئيسية', type: 'cash', balance: 14850, createdAt: now },
      { id: 'v_vodafone', name: 'فودافون كاش', type: 'wallet', balance: 9600, createdAt: now },
      { id: 'v_bank_main', name: 'بنك مصر - حساب المحل', type: 'bank', balance: 28500, createdAt: now }
    ],
    products: [
      { id: 'p1', name: 'شاحن سامسونج 25W أصلي', brand: 'سامسونج', category: 'شواحن وسماعات', buyPrice: 280, sellPrice: 450, qty: 18, totalBought: 52, totalSold: 34, minQty: 5, createdAt: now },
      { id: 'p2', name: 'اسكرينة آيفون 15 برو ماكس', brand: 'آيفون', category: 'جرابات واسكرينات', buyPrice: 45, sellPrice: 120, qty: 42, totalBought: 110, totalSold: 66, minQty: 10, createdAt: now },
      { id: 'p3', name: 'سماعة أنكر Soundcore R50i', brand: 'أنكر', category: 'شواحن وسماعات', buyPrice: 620, sellPrice: 950, qty: 9, totalBought: 28, totalSold: 19, minQty: 4, createdAt: now },
      { id: 'p4', name: 'شاشة سامسونج A54 أصلية', brand: 'سامسونج', category: 'قطع غيار صيانة', buyPrice: 1150, sellPrice: 1750, qty: 5, totalBought: 17, totalSold: 12, minQty: 3, createdAt: now },
      { id: 'p5', name: 'كابل تايب سي سريع أصلي', brand: 'أورايمو', category: 'اكسسوارات', buyPrice: 55, sellPrice: 130, qty: 30, totalBought: 78, totalSold: 48, minQty: 8, createdAt: now }
    ],
    parties: [
      { id: 'c1', role: 'customer', name: 'محمد علي', phone: '01012345678', openingBalance: 500, balance: 1250, notes: 'عميل دائم', createdAt: now },
      { id: 'c2', role: 'customer', name: 'محمود سامي', phone: '01122334455', openingBalance: 0, balance: 650, notes: '', createdAt: now },
      { id: 's1', role: 'supplier', name: 'شركة التوحيد للاستيراد', phone: '01298765432', openingBalance: 2000, balance: 4800, notes: 'مورد اكسسوارات', createdAt: now },
      { id: 's2', role: 'supplier', name: 'مخزن السماح لقطع الغيار', phone: '01055667788', openingBalance: 1000, balance: 2100, notes: 'قطع غيار صيانة', createdAt: now }
    ],
    employees: [
      { id: 'emp_1', name: 'أحمد حسن', role: 'فني صيانة ومبيعات', phone: '01099887766', active: true, createdAt: now },
      { id: 'emp_2', name: 'كريم طارق', role: 'موظف مبيعات', phone: '01144556677', active: true, createdAt: now },
      { id: 'emp_owner', name: 'صاحب المحل', role: 'مدير', phone: '', active: true, createdAt: now }
    ],
    transactions: [
      {
        id: 'tx1', createdAt: now, dateKey, monthKey, batchId: null,
        type: 'maintenance', title: 'صيانة سامسونج A54 - تغيير شاشة أصلية',
        amount: 1750, paymentMethod: 'cash', vaultId: 'v_cash_main', toVaultId: '',
        partyId: '', partyName: 'عميل نقدي', brand: 'سامسونج', deviceModel: 'A54',
        fault: 'تغيير شاشة أصلية', partsCost: 1150, maintenanceStatus: 'delivered',
        employeeId: 'emp_1', employeeName: 'أحمد حسن', items: [], notes: ''
      },
      {
        id: 'tx2', createdAt: now, dateKey, monthKey, batchId: null,
        type: 'accessory', title: 'شاحن سامسونج 25W ×2 + اسكرينة آيفون 15 ×1',
        amount: 1020, paymentMethod: 'cash', vaultId: 'v_vodafone', toVaultId: '',
        partyId: '', partyName: 'حسام الدين', brand: 'سامسونج', deviceModel: '',
        fault: '', partsCost: 0, maintenanceStatus: 'done',
        employeeId: 'emp_2', employeeName: 'كريم طارق',
        items: [
          { productId: 'p1', name: 'شاحن سامسونج 25W أصلي', qty: 2, unitPrice: 450, buyPrice: 280, lineTotal: 900 },
          { productId: 'p2', name: 'اسكرينة آيفون 15 برو ماكس', qty: 1, unitPrice: 120, buyPrice: 45, lineTotal: 120 }
        ],
        notes: ''
      },
      {
        id: 'tx3', createdAt: now, dateKey, monthKey, batchId: null,
        type: 'maintenance', title: 'صيانة آيفون 13 - تغيير بطارية وسوفت وير',
        amount: 1450, paymentMethod: 'cash', vaultId: 'v_cash_main', toVaultId: '',
        partyId: '', partyName: 'طارق عادل', brand: 'آيفون', deviceModel: 'iPhone 13',
        fault: 'تغيير بطارية', partsCost: 850, maintenanceStatus: 'done',
        employeeId: 'emp_1', employeeName: 'أحمد حسن', items: [], notes: ''
      },
      {
        id: 'tx4', createdAt: now, dateKey, monthKey, batchId: null,
        type: 'expense', title: 'فاتورة كهرباء وإنترنت المحل',
        amount: 650, paymentMethod: 'cash', vaultId: 'v_cash_main', toVaultId: '',
        partyId: '', partyName: '', brand: '', deviceModel: '', fault: '', partsCost: 0,
        maintenanceStatus: 'done', employeeId: 'emp_owner', employeeName: 'صاحب المحل', items: [], notes: ''
      },
      {
        id: 'tx5', createdAt: now, dateKey, monthKey, batchId: 'batch_prev',
        type: 'accessory', title: 'سماعة أنكر Soundcore R50i ×4',
        amount: 3800, paymentMethod: 'cash', vaultId: 'v_bank_main', toVaultId: '',
        partyId: '', partyName: 'مبيعات جملة', brand: 'أنكر', deviceModel: '', fault: '', partsCost: 0,
        maintenanceStatus: 'done', employeeId: 'emp_2', employeeName: 'كريم طارق',
        items: [{ productId: 'p3', name: 'سماعة أنكر Soundcore R50i', qty: 4, unitPrice: 950, buyPrice: 620, lineTotal: 3800 }],
        notes: ''
      },
      {
        id: 'tx6', createdAt: now, dateKey, monthKey, batchId: 'batch_prev',
        type: 'maintenance', title: 'صيانة شاومي نوت 13 - سوكت شحن',
        amount: 2400, paymentMethod: 'cash', vaultId: 'v_cash_main', toVaultId: '',
        partyId: '', partyName: 'وليد منصور', brand: 'شاومي', deviceModel: 'Note 13',
        fault: 'سوكت شحن', partsCost: 400, maintenanceStatus: 'delivered',
        employeeId: 'emp_1', employeeName: 'أحمد حسن', items: [], notes: ''
      }
    ],
    damages: [
      {
        id: 'dmg1', productId: 'p2', productName: 'اسكرينة آيفون 15 برو ماكس', brand: 'آيفون',
        qty: 2, unitCost: 45, totalLoss: 90, reason: 'كسر أثناء التركيب',
        dateKey, monthKey, createdAt: now, batchId: null
      }
    ],
    batches: [
      {
        id: 'batch_prev', number: 1, closedAt: now, dateKey, monthKey,
        totalIncome: 6200, totalExpense: 0, netProfit: 6200, txCount: 2, damageCount: 0,
        cashSnapshot: 11280, banksSnapshot: 37080, note: 'تقفيل وردية أمس'
      }
    ]
  };
}

async function captureAppScreens(browser) {
  console.log('1/4 Capturing fresh El-Bahr Pro real mobile screenshots...');
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });

  await page.goto(APP_URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 });
  await new Promise((r) => setTimeout(r, 900));
  const deviceCode = await page.evaluate(() => localStorage.getItem('hp_device_code_v1'));
  await page.screenshot({ path: path.join(SCREENS_DIR, '01_activation.png') });
  console.log('  - Captured 01_activation.png');

  const generated = generateActivationKey(deviceCode, '1M');
  await page.evaluate((lic) => {
    localStorage.setItem('hp_active_license_v1', JSON.stringify(lic));
  }, { ...generated, activatedAt: Date.now() });

  await page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 });
  await new Promise((r) => setTimeout(r, 800));
  await page.screenshot({ path: path.join(SCREENS_DIR, '02_auth.png') });
  console.log('  - Captured 02_auth.png');

  const demoState = buildDemoShopState();
  await page.evaluate((st) => {
    localStorage.setItem('hesabati_pro_data_v1', JSON.stringify(st));
  }, demoState);

  await page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 });
  await new Promise((r) => setTimeout(r, 900));
  await page.screenshot({ path: path.join(SCREENS_DIR, '03_home.png') });
  console.log('  - Captured 03_home.png');

  const clickButtonByText = async (needle) => {
    await page.evaluate((txt) => {
      const btns = Array.from(document.querySelectorAll('button'));
      const found = btns.find((b) => b.innerText && b.innerText.includes(txt));
      if (found) found.click();
    }, needle);
    await new Promise((r) => setTimeout(r, 500));
  };

  await clickButtonByText('+ صيانة');
  await page.evaluate(() => {
    const inputs = Array.from(document.querySelectorAll('.modal-card input'));
    const vals = ['سامسونج', 'Galaxy A54', 'تغيير شاشة أصلية', '1150', 'صيانة شاشة A54', '1750'];
    inputs.slice(0, vals.length).forEach((inp, idx) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(inp, vals[idx]);
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    });
  });
  await new Promise((r) => setTimeout(r, 400));
  await page.screenshot({ path: path.join(SCREENS_DIR, '04_maintenance.png') });
  console.log('  - Captured 04_maintenance.png');
  await page.evaluate(() => document.querySelector('.modal-head button')?.click());
  await new Promise((r) => setTimeout(r, 350));

  await clickButtonByText('نقطة بيع');
  await clickButtonByText('إضافة السطر للفاتورة');
  await new Promise((r) => setTimeout(r, 400));
  await page.screenshot({ path: path.join(SCREENS_DIR, '05_pos.png') });
  console.log('  - Captured 05_pos.png');
  await page.evaluate(() => document.querySelector('.modal-head button')?.click());
  await new Promise((r) => setTimeout(r, 350));

  await clickButtonByText('بضاعة المحل والتوالف');
  await new Promise((r) => setTimeout(r, 500));
  await page.screenshot({ path: path.join(SCREENS_DIR, '06_inventory.png') });
  console.log('  - Captured 06_inventory.png');

  await clickButtonByText('الرئيسية');
  await clickButtonByText('البنوك والخزن');
  await new Promise((r) => setTimeout(r, 500));
  await page.screenshot({ path: path.join(SCREENS_DIR, '07_vaults.png') });
  console.log('  - Captured 07_vaults.png');

  await clickButtonByText('الديون');
  await new Promise((r) => setTimeout(r, 500));
  await page.screenshot({ path: path.join(SCREENS_DIR, '08_debts.png') });
  console.log('  - Captured 08_debts.png');

  await clickButtonByText('التقرير');
  await new Promise((r) => setTimeout(r, 500));
  await page.screenshot({ path: path.join(SCREENS_DIR, '09_reports.png') });
  console.log('  - Captured 09_reports.png');

  await clickButtonByText('الزكاة');
  await new Promise((r) => setTimeout(r, 500));
  await page.screenshot({ path: path.join(SCREENS_DIR, '10_zakat.png') });
  console.log('  - Captured 10_zakat.png');

  await page.close();
}

function getDurationSec(filePath) {
  const res = spawnSync(ffmpegPath, ['-i', filePath], { encoding: 'utf8' });
  const m = (res.stderr || '').match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!m) return 6.0;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

async function synthesizeSmoothEgyptian(text, mp3Path, attempts = 10) {
  if (fs.existsSync(mp3Path) && fs.statSync(mp3Path).size > 2000) return;
  for (let i = 1; i <= attempts; i++) {
    const tts = new MsEdgeTTS();
    try {
      await tts.setMetadata(VOICE_NAME, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
      // Natural normal speed (no +6% robotic speedup!)
      const { audioStream } = tts.toStream(text);
      const chunks = [];
      await new Promise((resolve, reject) => {
        audioStream.on('data', (c) => chunks.push(c));
        audioStream.on('end', resolve);
        audioStream.on('error', reject);
      });
      const buf = Buffer.concat(chunks);
      if (buf.length < 1500) throw new Error('Empty audio');
      fs.writeFileSync(mp3Path, buf);
      return;
    } catch (err) {
      console.log(`    retry ${i}/${attempts} for ${path.basename(mp3Path)}: ${err.message}`);
      await new Promise((r) => setTimeout(r, 1200 + 600 * i));
      if (i === attempts) throw err;
    } finally {
      try { tts.close(); } catch { /* ignore */ }
    }
  }
}

async function buildAudioMaster() {
  console.log(`2/4 Generating smooth Egyptian Arabic voiceover (${VOICE_NAME}) & lossless WAV master...`);
  const items = [];

  for (let idx = 0; idx < SCENES.length; idx++) {
    const scene = SCENES[idx];
    const mp3Path = path.join(AUDIO_DIR, `${scene.id}.mp3`);
    const wavPath = path.join(WAV_DIR, `${scene.id}.wav`);

    await synthesizeSmoothEgyptian(scene.spoken, mp3Path);
    await new Promise((r) => setTimeout(r, 350));

    const rawDur = getDurationSec(mp3Path);
    const padDur = idx === SCENES.length - 1 ? 0.8 : 0.4;
    const totalDur = Number((rawDur + padDur).toFixed(3));
    const fadeOutStart = Math.max(0.1, rawDur - 0.06).toFixed(3);

    // Decode to clean lossless 48kHz stereo WAV with smooth fade-in/out & clean silence gap (ZERO AAC cut clicks!)
    execFileSync(ffmpegPath, [
      '-y',
      '-i', mp3Path,
      '-af', `afade=t=in:st=0:d=0.04,afade=t=out:st=${fadeOutStart}:d=0.06,apad=pad_dur=${padDur}`,
      '-t', totalDur.toFixed(3),
      '-ar', '48000',
      '-ac', '2',
      '-c:a', 'pcm_s16le',
      wavPath
    ], { stdio: 'pipe' });

    const exactWavDur = getDurationSec(wavPath);
    console.log(`  - ${scene.id}.wav (${exactWavDur.toFixed(2)}s)`);
    items.push({ idx, scene, wavPath, duration: exactWavDur });
  }

  // Concatenate all lossless WAVs into ONE continuous studio-leveled master WAV
  const wavConcatFile = path.join(WAV_DIR, 'wav_list.txt');
  fs.writeFileSync(
    wavConcatFile,
    items.map((it) => `file '${it.wavPath.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'),
    'utf8'
  );
  const masterWav = path.join(WAV_DIR, 'master_voice.wav');
  execFileSync(ffmpegPath, [
    '-y',
    '-f', 'concat',
    '-safe', '0',
    '-i', wavConcatFile,
    '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11',
    '-ar', '48000',
    '-ac', '2',
    '-c:a', 'pcm_s16le',
    masterWav
  ], { stdio: 'pipe' });

  return { items, masterWav };
}

async function renderVerticalFrames(browser, items) {
  console.log('3/4 Rendering 1080x1920 vertical Reels frames for El-Bahr Pro...');
  const page = await browser.newPage();
  await page.setViewport({ width: 1080, height: 1920, deviceScaleFactor: 1 });

  for (const item of items) {
    const imgB64 = fs.readFileSync(path.join(SCREENS_DIR, item.scene.screenFile)).toString('base64');
    const progressPct = Math.round(((item.idx + 1) / SCENES.length) * 100);

    const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@700;800;900&display=swap" rel="stylesheet" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 1080px;
    height: 1920px;
    background: radial-gradient(circle at 50% 18%, rgba(245,166,91,0.24), transparent 52%),
                radial-gradient(circle at 50% 90%, rgba(52,211,153,0.12), transparent 45%),
                #0b0908;
    color: #f7f3ee;
    font-family: 'Cairo', 'Segoe UI', Tahoma, Arial, sans-serif;
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 56px 52px 60px;
    overflow: hidden;
  }
  .progress-wrap {
    width: 100%;
    height: 10px;
    background: rgba(255,255,255,0.1);
    border-radius: 99px;
    overflow: hidden;
    margin-bottom: 32px;
  }
  .progress-bar {
    height: 100%;
    width: ${progressPct}%;
    background: linear-gradient(90deg, #e28d3b, #f5a65b);
    border-radius: 99px;
  }
  .top-row {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 20px;
  }
  .brand-pill {
    background: rgba(245,166,91,0.18);
    border: 2px solid rgba(245,166,91,0.65);
    color: #f5a65b;
    padding: 10px 28px;
    border-radius: 999px;
    font-size: 32px;
    font-weight: 800;
  }
  .role-pill {
    background: rgba(52,211,153,0.15);
    border: 2px solid rgba(52,211,153,0.5);
    color: #34d399;
    padding: 10px 26px;
    border-radius: 999px;
    font-size: 28px;
    font-weight: 800;
  }
  .headline {
    font-size: 52px;
    font-weight: 900;
    text-align: center;
    line-height: 1.3;
    margin-bottom: 30px;
    color: #ffffff;
    text-shadow: 0 6px 26px rgba(0,0,0,0.6);
  }
  .phone-frame {
    width: 556px;
    height: 1170px;
    border-radius: 54px;
    padding: 16px;
    background: linear-gradient(160deg, #3c3128, #191411);
    box-shadow: 0 36px 90px rgba(0,0,0,0.78), 0 0 0 3px rgba(245,166,91,0.42);
    display: flex;
    align-items: center;
    justify-content: center;
    margin-bottom: 32px;
  }
  .phone-screen {
    width: 100%;
    height: 100%;
    border-radius: 42px;
    overflow: hidden;
    background: #0d0b0a;
  }
  .phone-screen img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: top center;
    display: block;
  }
  .caption-box {
    width: 100%;
    min-height: 226px;
    background: rgba(23, 19, 17, 0.95);
    border: 3px solid rgba(245, 166, 91, 0.65);
    border-radius: 34px;
    padding: 26px 34px;
    display: flex;
    align-items: center;
    justify-content: center;
    text-align: center;
    box-shadow: 0 18px 46px rgba(0,0,0,0.65);
  }
  .caption-text {
    font-size: 38px;
    font-weight: 800;
    line-height: 1.55;
    color: #ffffff;
  }
  .caption-text span {
    color: #f5a65b;
  }
  .footer-url {
    margin-top: 20px;
    font-size: 28px;
    font-weight: 800;
    color: #f2be68;
  }
</style>
</head>
<body>
  <div class="progress-wrap"><div class="progress-bar"></div></div>
  <div class="top-row">
    <div class="brand-pill">البحر برو</div>
    <div class="role-pill">${item.scene.audience}</div>
  </div>
  <div class="headline">${item.scene.title}</div>
  <div class="phone-frame">
    <div class="phone-screen">
      <img src="data:image/png;base64,${imgB64}" />
    </div>
  </div>
  <div class="caption-box">
    <div class="caption-text">${item.scene.caption}</div>
  </div>
  <div class="footer-url">تطوير: م. محمد البحر &nbsp;•&nbsp; واتساب: 01002507970</div>
</body>
</html>`;

    await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 15000 });
    await Promise.race([
      page.evaluate(() => document.fonts.ready),
      new Promise((r) => setTimeout(r, 1200))
    ]);
    const framePath = path.join(FRAMES_DIR, `${item.scene.id}.png`);
    await page.screenshot({ path: framePath });
    item.framePath = framePath;
  }
  await page.close();
  console.log(`  - Rendered ${items.length} frames`);
}

function assembleSeamlessMp4(items, masterWav) {
  console.log('4/4 Muxing seamless continuous video + studio-mastered audio into ElBahrPro-Reels-AR.mp4...');
  // FFmpeg concat demuxer for exact per-frame durations + single-pass H.264 & single-pass AAC encode (ZERO cuts/clicks!)
  const lines = [];
  for (const item of items) {
    lines.push(`file '${item.framePath.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`);
    lines.push(`duration ${item.duration.toFixed(3)}`);
  }
  // Repeat last file per ffmpeg concat demuxer spec
  const lastFrame = items[items.length - 1].framePath.replace(/\\/g, '/').replace(/'/g, "'\\''");
  lines.push(`file '${lastFrame}'`);

  const imgListPath = path.join(FRAMES_DIR, 'frames.txt');
  fs.writeFileSync(imgListPath, lines.join('\n'), 'utf8');

  execFileSync(ffmpegPath, [
    '-y',
    '-f', 'concat',
    '-safe', '0',
    '-i', imgListPath,
    '-i', masterWav,
    '-vsync', 'vfr',
    '-vf', 'fps=30,scale=1080:1920,format=yuv420p',
    '-c:v', 'libx264',
    '-preset', 'medium',
    '-crf', '22',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', '160k',
    '-ar', '48000',
    '-ac', '2',
    '-shortest',
    '-movflags', '+faststart',
    OUT_MP4
  ], { stdio: 'pipe' });

  const stat = fs.statSync(OUT_MP4);
  const totalDur = getDurationSec(OUT_MP4);
  console.log(`DONE! Saved ${OUT_MP4} (${(stat.size / (1024 * 1024)).toFixed(2)} MB, ${totalDur.toFixed(1)}s)`);
}

async function main() {
  const browser = await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });
  try {
    await captureAppScreens(browser);
    const { items, masterWav } = await buildAudioMaster();
    await renderVerticalFrames(browser, items);
    assembleSeamlessMp4(items, masterWav);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('EL-BAHR VIDEO BUILD FAILED:', err);
  process.exit(1);
});
