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
const SCREENS_DIR = path.join(__dirname, 'screens');
const AUDIO_DIR = path.join(__dirname, 'audio');
const FRAMES_DIR = path.join(__dirname, 'frames');
const CLIPS_DIR = path.join(__dirname, 'clips');
const OUT_MP4 = path.join(__dirname, 'HesabatiPro-Reels-AR.mp4');
const APP_URL = 'http://localhost:5173/';

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
];
const CHROME_PATH = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!CHROME_PATH) throw new Error('Chrome/Edge executable not found');

for (const d of [SCREENS_DIR, AUDIO_DIR, FRAMES_DIR, CLIPS_DIR]) {
  fs.mkdirSync(d, { recursive: true });
}

// 10-scene, 20-beat Reels script in natural Egyptian Arabic (for Customer, Employee & Manager)
const SCENES = [
  {
    id: '01_activation',
    screenFile: '01_activation.png',
    audience: 'للعميل والمدير',
    title: 'حساباتي برو لمحلات الموبايلات',
    beats: [
      {
        spoken: 'لو عندك محل موبايلات وصيانة، برنامج حساباتي برو بيجمعلك كل حسابات محلك في مكان واحد.',
        caption: 'لو عندك محل موبايلات وصيانة، <span>حساباتي برو</span> بيجمعلك كل حسابات محلك في مكان واحد.'
      },
      {
        spoken: 'البرنامج شغال بنظام تفعيل آمن بكود خاص لكل جهاز عشان بياناتك تفضل محمية.',
        caption: 'البرنامج شغال بنظام <span>تفعيل آمن</span> بكود خاص لكل جهاز عشان بياناتك تفضل محمية.'
      }
    ]
  },
  {
    id: '02_auth',
    screenFile: '02_auth.png',
    audience: 'للمدير والموظف',
    title: 'مزامنة لحظية على أي شبكة',
    beats: [
      {
        spoken: 'بتعمل حساب واحد بس وتفتحه على كمبيوتر المحل وموبايلك في نفس الوقت.',
        caption: 'بتعمل حساب واحد بس وتفتحه على <span>كمبيوتر المحل وموبايلك</span> في نفس الوقت.'
      },
      {
        spoken: 'حتى لو أنت بره المحل وعلى داتا الموبايل، كل حركة هتشوفها لحظة بلحظة.',
        caption: 'حتى لو بره المحل وعلى <span>داتا الموبايل</span>، كل حركة بتظهرلك لحظة بلحظة.'
      }
    ]
  },
  {
    id: '03_home',
    screenFile: '03_home.png',
    audience: 'للمدير',
    title: 'كل أرقام محلك قدام عينك',
    beats: [
      {
        spoken: 'من الشاشة الرئيسية، المدير بيشوف دخل ومصروف وصافي اليوم وهدف الشهر في ثانية.',
        caption: 'من الشاشة الرئيسية، <span>المدير</span> بيشوف دخل ومصروف وصافي اليوم وهدف الشهر في ثانية.'
      },
      {
        spoken: 'وبتشوف رصيد الخزن والبنوك، وتقدر تخفي المبالغ كلها بضغطة زرار واحدة.',
        caption: 'وبتشوف رصيد الخزن والبنوك، وتقدر <span>تخفي المبالغ</span> بضغطة زرار واحدة.'
      }
    ]
  },
  {
    id: '04_maintenance',
    screenFile: '04_maintenance.png',
    audience: 'للموظف',
    title: 'تسجيل كل جهاز داخل الصيانة',
    beats: [
      {
        spoken: 'الموظف في المحل بيسجل كل جهاز صيانة داخل المحل بالماركة والموديل والعطل.',
        caption: '<span>الموظف</span> بيسجّل كل جهاز صيانة داخل المحل بالماركة والموديل والعطل.'
      },
      {
        spoken: 'وبيحدد تكلفة قطع الغيار وحالة الجهاز والفلوس دخلت أنهي خزنة عشان مفيش جنيه يضيع.',
        caption: 'مع تكلفة قطع الغيار وحالة الجهاز والخزنة عشان <span>مفيش جنيه يضيع</span>.'
      }
    ]
  },
  {
    id: '05_pos',
    screenFile: '05_pos.png',
    audience: 'للموظف',
    title: 'نقطة بيع سريعة وخصم فوري',
    beats: [
      {
        spoken: 'وفي البيع، نقطة البيع بتسجل الفاتورة بسطور وتخصم البضاعة من المخزن تلقائياً.',
        caption: 'في <span>نقطة البيع</span> بتسجّل الفاتورة وتخصم البضاعة من المخزن تلقائياً.'
      },
      {
        spoken: 'سواء العميل دفع كاش للخزنة أو آجل على حسابه، وكله بيتسجل باسم الموظف.',
        caption: 'سواء البيع <span>كاش أو آجل</span> على حساب العميل، وكله بيتسجل باسم الموظف.'
      }
    ]
  },
  {
    id: '06_inventory',
    screenFile: '06_inventory.png',
    audience: 'للموظف والمدير',
    title: 'بضاعة المحل والتوالف',
    beats: [
      {
        spoken: 'بضاعة المحل بتعرفك المتبقي من كل صنف وقيمة المخزون بسعر الشراء وسعر البيع.',
        caption: '<span>بضاعة المحل</span> بتحسبلك المتبقي وقيمة المخزون بسعر الشراء وسعر البيع.'
      },
      {
        spoken: 'ولو فيه صنف اتلف، بتسجله في التوالف وبيتخصم من المخزن من غير ما يأثر على الخزنة.',
        caption: 'و<span>التوالف</span> بتتخصم من المخزن وتتحسب لوحدها من غير ما تلخبط الخزنة.'
      }
    ]
  },
  {
    id: '07_vaults',
    screenFile: '07_vaults.png',
    audience: 'للمدير والموظف',
    title: 'الخزنة والبنوك بحماية كاملة',
    beats: [
      {
        spoken: 'بتتابع خزنة الكاش وفودافون كاش والبنوك، وتعمل إيداع وسحب وتحويل بينهم بسهولة.',
        caption: 'بتتابع <span>خزنة الكاش والمحافظ والبنوك</span> مع إيداع وسحب وتحويل بينهم.'
      },
      {
        spoken: 'والأهم، البرنامج بيمنع أي موظف يسحب مصروف أكبر من الرصيد الموجود في الخزنة.',
        caption: 'والأهم: <span>حماية تلقائية</span> تمنع سحب أي مبلغ أكبر من رصيد الخزنة.'
      }
    ]
  },
  {
    id: '08_debts',
    screenFile: '08_debts.png',
    audience: 'للمدير والموظف',
    title: 'العملاء والموردين والموظفين',
    beats: [
      {
        spoken: 'كل عميل ومورد ليه دفتر حساب خاص بيه بالرصيد والحركات وسداد وقبض في ثواني.',
        caption: 'لكل عميل ومورد <span>دفتر حساب مستقل</span> بالرصيد وحركات السداد والقبض.'
      },
      {
        spoken: 'وكمان بتبدّل وردية الموظفين بضغطة واحدة عشان تعرف شغل كل موظف في محلك.',
        caption: 'وتقدر تبدّل <span>وردية الموظف</span> بضغطة واحدة وتتابع شغل كل موظف.'
      }
    ]
  },
  {
    id: '09_reports',
    screenFile: '09_reports.png',
    audience: 'للمدير',
    title: 'التقرير الشهري وتقفيل اليوم',
    beats: [
      {
        spoken: 'في التقرير الشهري بتشوف صافي الربح وأكتر الخدمات طلباً وربح البضاعة وأداء الموظفين.',
        caption: '<span>التقرير الشهري</span> بيعرضلك صافي الربح وأكتر الخدمات وأداء الموظفين.'
      },
      {
        spoken: 'وآخر اليوم بتضغط تقفيل اليوم، فالحركات تتحفظ وتتحمي نهائياً من أي تعديل أو حذف.',
        caption: 'ومع <span>تقفيل اليوم</span>، حركات اليوم بتتحفظ وتتحمي نهائياً من التعديل.'
      }
    ]
  },
  {
    id: '10_zakat',
    screenFile: '10_zakat.png',
    audience: 'للعميل والمدير',
    title: 'حاسبة الزكاة وجرّب دلوقتي',
    beats: [
      {
        spoken: 'وكمان فيه حاسبة زكاة تلقائية بتحسبلك الزكاة المستحقة على فلوسك وبضاعتك وديونك.',
        caption: 'وكمان <span>حاسبة زكاة تلقائية</span> على فلوسك وبضاعتك وديونك.'
      },
      {
        spoken: 'حساباتي برو بيشتغل على الموبايل والكمبيوتر، ابعتلنا دلوقتي على واتساب زيرو مية، متين وخمسين، تسعة وسبعين سبعين، وابدأ شغلك!',
        caption: '<span>حساباتي برو</span> على الموبايل والكمبيوتر — تواصل واتساب: <span dir="ltr">01002507970</span>'
      }
    ]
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
      ownerTitle: 'حساباتي برو',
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
        type: 'maintenance', title: 'صيانة شاومي نوت 13 - سوكت شحن وصيانة بوردة',
        amount: 2400, paymentMethod: 'cash', vaultId: 'v_cash_main', toVaultId: '',
        partyId: '', partyName: 'وليد منصور', brand: 'شاومي', deviceModel: 'Note 13',
        fault: 'سوكت شحن', partsCost: 400, maintenanceStatus: 'delivered',
        employeeId: 'emp_1', employeeName: 'أحمد حسن', items: [], notes: ''
      },
      {
        id: 'tx7', createdAt: now, dateKey, monthKey, batchId: 'batch_prev',
        type: 'purchase', title: 'شراء بضاعة اكسسوارات وشواحن',
        amount: 4200, paymentMethod: 'credit', vaultId: '', toVaultId: '',
        partyId: 's1', partyName: 'شركة التوحيد للاستيراد', brand: 'سامسونج', deviceModel: '',
        fault: '', partsCost: 0, maintenanceStatus: 'done',
        employeeId: 'emp_owner', employeeName: 'صاحب المحل', items: [], notes: ''
      },
      {
        id: 'tx8', createdAt: now, dateKey, monthKey, batchId: 'batch_prev',
        type: 'debt_collect', title: 'قبض من العميل: محمد علي',
        amount: 750, paymentMethod: 'cash', vaultId: 'v_cash_main', toVaultId: '',
        partyId: 'c1', partyName: 'محمد علي', brand: '', deviceModel: '',
        fault: '', partsCost: 0, maintenanceStatus: 'done',
        employeeId: 'emp_2', employeeName: 'كريم طارق', items: [], notes: ''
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
        totalIncome: 6200, totalExpense: 0, netProfit: 6200, txCount: 4, damageCount: 0,
        cashSnapshot: 11280, banksSnapshot: 37080, note: 'تقفيل وردية أمس'
      }
    ]
  };
}

async function captureAppScreens(browser) {
  console.log('1/4 Capturing real mobile app screenshots...');
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });

  // Screen 1: Activation Screen (fresh state)
  await page.goto(APP_URL, { waitUntil: 'networkidle0' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle0' });
  await new Promise((r) => setTimeout(r, 700));
  const deviceCode = await page.evaluate(() => localStorage.getItem('hp_device_code_v1'));
  await page.screenshot({ path: path.join(SCREENS_DIR, '01_activation.png') });
  console.log('  - Captured 01_activation.png (device:', deviceCode, ')');

  // Generate valid license for this headless browser session so we reach real app screens
  const generated = generateActivationKey(deviceCode, '1M');
  await page.evaluate((lic) => {
    localStorage.setItem('hp_active_license_v1', JSON.stringify(lic));
  }, { ...generated, activatedAt: Date.now() });

  // Screen 2: Cloud Account / Online Sync Screen
  await page.reload({ waitUntil: 'networkidle0' });
  await new Promise((r) => setTimeout(r, 600));
  await page.screenshot({ path: path.join(SCREENS_DIR, '02_auth.png') });
  console.log('  - Captured 02_auth.png');

  // Seed rich realistic mobile shop demo data
  const demoState = buildDemoShopState();
  await page.evaluate((st) => {
    localStorage.setItem('hesabati_pro_data_v1', JSON.stringify(st));
  }, demoState);

  // Screen 3: Home Dashboard
  await page.reload({ waitUntil: 'networkidle0' });
  await new Promise((r) => setTimeout(r, 800));
  await page.screenshot({ path: path.join(SCREENS_DIR, '03_home.png') });
  console.log('  - Captured 03_home.png');

  // Helper to click button containing Arabic text
  const clickButtonByText = async (needle) => {
    await page.evaluate((txt) => {
      const btns = Array.from(document.querySelectorAll('button'));
      const found = btns.find((b) => b.innerText && b.innerText.includes(txt));
      if (found) found.click();
    }, needle);
    await new Promise((r) => setTimeout(r, 500));
  };

  // Screen 4: Maintenance Modal filled out
  await clickButtonByText('+ صيانة');
  await page.evaluate(() => {
    const setVal = (sel, val) => {
      const el = document.querySelector(sel);
      if (!el) return;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const inputs = Array.from(document.querySelectorAll('.modal-card input'));
    // Brand, Model, Fault, PartsCost, Title, Amount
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

  // Screen 5: POS Modal with real items added
  await clickButtonByText('نقطة بيع');
  await clickButtonByText('إضافة السطر للفاتورة');
  await new Promise((r) => setTimeout(r, 400));
  await page.screenshot({ path: path.join(SCREENS_DIR, '05_pos.png') });
  console.log('  - Captured 05_pos.png');
  await page.evaluate(() => document.querySelector('.modal-head button')?.click());
  await new Promise((r) => setTimeout(r, 350));

  // Screen 6: Inventory & Damages
  await clickButtonByText('بضاعة المحل والتوالف');
  await new Promise((r) => setTimeout(r, 500));
  await page.screenshot({ path: path.join(SCREENS_DIR, '06_inventory.png') });
  console.log('  - Captured 06_inventory.png');

  // Screen 7: Vaults & Banks (back to home then vaults)
  await clickButtonByText('الرئيسية');
  await clickButtonByText('البنوك والخزن');
  await new Promise((r) => setTimeout(r, 500));
  await page.screenshot({ path: path.join(SCREENS_DIR, '07_vaults.png') });
  console.log('  - Captured 07_vaults.png');

  // Screen 8: Debts / Customers / Suppliers / Employees
  await clickButtonByText('الديون');
  await new Promise((r) => setTimeout(r, 500));
  await page.screenshot({ path: path.join(SCREENS_DIR, '08_debts.png') });
  console.log('  - Captured 08_debts.png');

  // Screen 9: Monthly Reports & Daily Closing
  await clickButtonByText('التقرير');
  await new Promise((r) => setTimeout(r, 500));
  await page.screenshot({ path: path.join(SCREENS_DIR, '09_reports.png') });
  console.log('  - Captured 09_reports.png');

  // Screen 10: Zakat Calculator
  await clickButtonByText('الزكاة');
  await new Promise((r) => setTimeout(r, 500));
  await page.screenshot({ path: path.join(SCREENS_DIR, '10_zakat.png') });
  console.log('  - Captured 10_zakat.png');

  await page.close();
}

function getAudioDurationSec(mp3Path) {
  const res = spawnSync(ffmpegPath, ['-i', mp3Path], { encoding: 'utf8' });
  const stderr = res.stderr || '';
  const m = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!m) return 4.0;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

async function synthesizeWithRetry(text, mp3Path, attempts = 10) {
  if (fs.existsSync(mp3Path) && fs.statSync(mp3Path).size > 2000) {
    return;
  }
  for (let i = 1; i <= attempts; i++) {
    const tts = new MsEdgeTTS();
    try {
      await tts.setMetadata('ar-EG-ShakirNeural', OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
      const { audioStream } = tts.toStream(text, { rate: '+6%' });
      const chunks = [];
      await new Promise((resolve, reject) => {
        audioStream.on('data', (c) => chunks.push(c));
        audioStream.on('end', resolve);
        audioStream.on('error', reject);
      });
      const buf = Buffer.concat(chunks);
      if (buf.length < 1000) throw new Error('Empty audio buffer');
      fs.writeFileSync(mp3Path, buf);
      return;
    } catch (err) {
      console.log(`    retry ${i}/${attempts} for ${path.basename(mp3Path)}: ${err.message}`);
      await new Promise((r) => setTimeout(r, 1200 + 600 * i));
      if (i === attempts) {
        // Guaranteed fallback to Arabic Google TTS if Edge rate-limits after 10 attempts
        console.log(`    using fallback Arabic TTS for ${path.basename(mp3Path)}`);
        const encoded = encodeURIComponent(text);
        execFileSync('curl.exe', [
          '-4', '-sL', '-o', mp3Path,
          `https://translate.google.com/translate_tts?ie=UTF-8&tl=ar&client=tw-ob&q=${encoded}`
        ], { stdio: 'pipe' });
        if (fs.existsSync(mp3Path) && fs.statSync(mp3Path).size > 1000) return;
        throw err;
      }
    } finally {
      try { tts.close(); } catch { /* ignore */ }
    }
  }
}

async function generateVoiceovers() {
  console.log('2/4 Generating Egyptian Arabic Neural Voiceovers (ar-EG-ShakirNeural)...');
  const beatManifest = [];
  let globalIdx = 0;

  for (let sIdx = 0; sIdx < SCENES.length; sIdx++) {
    const scene = SCENES[sIdx];
    for (let bIdx = 0; bIdx < scene.beats.length; bIdx++) {
      globalIdx++;
      const beat = scene.beats[bIdx];
      const tag = `${String(globalIdx).padStart(2, '0')}_${scene.id}_b${bIdx + 1}`;
      const mp3Path = path.join(AUDIO_DIR, `${tag}.mp3`);

      await synthesizeWithRetry(beat.spoken, mp3Path);
      await new Promise((r) => setTimeout(r, 250));
      const dur = getAudioDurationSec(mp3Path);
      console.log(`  - ${tag}.mp3 (${dur.toFixed(2)}s)`);

      beatManifest.push({
        tag,
        sceneIdx: sIdx,
        totalScenes: SCENES.length,
        scene,
        beat,
        mp3Path,
        duration: dur + 0.3
      });
    }
  }
  return beatManifest;
}

async function renderVerticalFrames(browser, manifest) {
  console.log('3/4 Rendering 1080x1920 vertical Reels frames with crisp RTL captions...');
  const page = await browser.newPage();
  await page.setViewport({ width: 1080, height: 1920, deviceScaleFactor: 1 });

  for (const item of manifest) {
    const imgB64 = fs.readFileSync(path.join(SCREENS_DIR, item.scene.screenFile)).toString('base64');
    const progressPct = Math.round(((item.sceneIdx + 1) / item.totalScenes) * 100);

    const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@600;700;800;900&display=swap" rel="stylesheet" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 1080px;
    height: 1920px;
    background: radial-gradient(circle at 50% 18%, rgba(245,166,91,0.22), transparent 52%),
                radial-gradient(circle at 50% 90%, rgba(52,211,153,0.12), transparent 45%),
                #0b0908;
    color: #f7f3ee;
    font-family: 'Cairo', 'Segoe UI', Tahoma, sans-serif;
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 58px 54px 64px;
    overflow: hidden;
  }
  .progress-wrap {
    width: 100%;
    height: 10px;
    background: rgba(255,255,255,0.1);
    border-radius: 99px;
    overflow: hidden;
    margin-bottom: 34px;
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
    margin-bottom: 22px;
  }
  .brand-pill {
    background: rgba(245,166,91,0.16);
    border: 2px solid rgba(245,166,91,0.55);
    color: #f5a65b;
    padding: 10px 26px;
    border-radius: 999px;
    font-size: 30px;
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
    font-size: 56px;
    font-weight: 900;
    text-align: center;
    line-height: 1.25;
    margin-bottom: 34px;
    color: #ffffff;
    text-shadow: 0 6px 26px rgba(0,0,0,0.6);
  }
  .phone-frame {
    position: relative;
    width: 556px;
    height: 1170px;
    border-radius: 54px;
    padding: 16px;
    background: linear-gradient(160deg, #3c3128, #191411);
    box-shadow: 0 36px 90px rgba(0,0,0,0.78), 0 0 0 3px rgba(245,166,91,0.38);
    display: flex;
    align-items: center;
    justify-content: center;
    margin-bottom: 34px;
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
    min-height: 230px;
    background: rgba(23, 19, 17, 0.94);
    border: 3px solid rgba(245, 166, 91, 0.6);
    border-radius: 34px;
    padding: 28px 36px;
    display: flex;
    align-items: center;
    justify-content: center;
    text-align: center;
    box-shadow: 0 18px 46px rgba(0,0,0,0.65);
  }
  .caption-text {
    font-size: 40px;
    font-weight: 800;
    line-height: 1.5;
    color: #ffffff;
  }
  .caption-text span {
    color: #f5a65b;
  }
  .footer-url {
    margin-top: 22px;
    font-size: 27px;
    font-weight: 800;
    color: #f2be68;
    direction: rtl;
    letter-spacing: 0.3px;
  }
</style>
</head>
<body>
  <div class="progress-wrap"><div class="progress-bar"></div></div>
  <div class="top-row">
    <div class="brand-pill">حساباتي برو</div>
    <div class="role-pill">${item.scene.audience}</div>
  </div>
  <div class="headline">${item.scene.title}</div>
  <div class="phone-frame">
    <div class="phone-screen">
      <img src="data:image/png;base64,${imgB64}" />
    </div>
  </div>
  <div class="caption-box">
    <div class="caption-text">${item.beat.caption}</div>
  </div>
  <div class="footer-url">تطوير: محمد البحر &nbsp;•&nbsp; واتساب: 01002507970</div>
</body>
</html>`;

    await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 15000 });
    await Promise.race([
      page.evaluate(() => document.fonts.ready),
      new Promise((r) => setTimeout(r, 1200))
    ]);
    const framePath = path.join(FRAMES_DIR, `${item.tag}.png`);
    await page.screenshot({ path: framePath });
    item.framePath = framePath;
  }

  await page.close();
  console.log(`  - Rendered ${manifest.length} vertical Reels frames (1080x1920)`);
}

function assembleMp4(manifest) {
  console.log('4/4 Assembling final WhatsApp/Reels MP4 via ffmpeg...');
  const concatLines = [];

  for (const item of manifest) {
    const clipPath = path.join(CLIPS_DIR, `${item.tag}.mp4`);
    execFileSync(ffmpegPath, [
      '-y',
      '-loop', '1',
      '-i', item.framePath,
      '-i', item.mp3Path,
      '-t', item.duration.toFixed(3),
      '-vf', 'scale=1080:1920,format=yuv420p',
      '-af', 'apad=pad_dur=0.3',
      '-c:v', 'libx264',
      '-preset', 'medium',
      '-r', '30',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-ar', '44100',
      '-ac', '2',
      '-b:a', '128k',
      '-shortest',
      clipPath
    ], { stdio: 'pipe' });

    concatLines.push(`file '${clipPath.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`);
  }

  const listPath = path.join(CLIPS_DIR, 'concat.txt');
  fs.writeFileSync(listPath, concatLines.join('\n'), 'utf8');

  execFileSync(ffmpegPath, [
    '-y',
    '-f', 'concat',
    '-safe', '0',
    '-i', listPath,
    '-c', 'copy',
    '-movflags', '+faststart',
    OUT_MP4
  ], { stdio: 'pipe' });

  const stat = fs.statSync(OUT_MP4);
  const totalDur = getAudioDurationSec(OUT_MP4);
  console.log(`DONE! Saved ${OUT_MP4} (${(stat.size / (1024 * 1024)).toFixed(2)} MB, ${totalDur.toFixed(1)}s)`);
}

async function main() {
  const browser = await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });
  try {
    const hasAllScreens = SCENES.every((s) => fs.existsSync(path.join(SCREENS_DIR, s.screenFile)));
    if (!hasAllScreens) {
      await captureAppScreens(browser);
    } else {
      console.log('1/4 Reusing 10 already-captured real app screenshots...');
    }
    const manifest = await generateVoiceovers();
    await renderVerticalFrames(browser, manifest);
    assembleMp4(manifest);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('VIDEO BUILD FAILED:', err);
  process.exit(1);
});
