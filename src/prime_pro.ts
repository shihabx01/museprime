import { invoke } from "@tauri-apps/api/core";
import pkg from "../package.json";
import type { ManagerSnapshot } from "./types";
import { getLanguage, setLanguage, tr } from "./i18n";

const APP_VERSION = typeof pkg?.version === "string" && pkg.version ? pkg.version : "0.9.19";

// ---------------------------------------------------------------------------
// MusePrime v0.9.14 Pro Suite:
//  1. BYOK API Studio (Direct Gemini / OpenAI / DeepSeek / OpenRouter / Groq / Custom + Continue Chat)
//  2. First-Launch Onboarding Wizard & Help/FAQ
//  3. Privacy & Security Trust Center
//  4. In-App Bug Report & Feature Request (GitHub Issue + Copy Diagnostics)
// ---------------------------------------------------------------------------

export type PrimeProModalKind = "byok" | "guide" | "security" | "bug" | "vault" | "backup" | null;

export interface ByokPreset {
  id: string;
  name: string;
  protocol: "openai" | "gemini";
  baseUrl: string;
  defaultModel: string;
  models: string[];
  hint: string;
  freeTier?: boolean;
}

export const BYOK_PRESETS: ByokPreset[] = [
  {
    id: "gemini",
    name: "Google Gemini",
    protocol: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com",
    defaultModel: "gemini-2.5-flash",
    models: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"],
    hint: "Free API key from aistudio.google.com",
    freeTier: true,
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    protocol: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "google/gemini-2.5-flash",
    models: [
      "google/gemini-2.5-flash",
      "anthropic/claude-3.7-sonnet",
      "openai/gpt-4o-mini",
      "deepseek/deepseek-chat-v3-0324:free",
      "meta-llama/llama-3.3-70b-instruct:free",
    ],
    hint: "200+ free & paid models with 1 key",
    freeTier: true,
  },
  {
    id: "groq",
    name: "Groq",
    protocol: "openai",
    baseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "llama-3.3-70b-versatile",
    models: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant", "deepseek-r1-distill-llama-70b"],
    hint: "Ultra-fast free API tier (console.groq.com)",
    freeTier: true,
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    protocol: "openai",
    baseUrl: "https://api.deepseek.com/v1",
    defaultModel: "deepseek-chat",
    models: ["deepseek-chat", "deepseek-reasoner"],
    hint: "Official DeepSeek API (platform.deepseek.com)",
  },
  {
    id: "openai",
    name: "OpenAI",
    protocol: "openai",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    models: ["gpt-4o-mini", "gpt-4o", "o4-mini"],
    hint: "Official OpenAI API (platform.openai.com)",
  },
  {
    id: "custom",
    name: "Custom / Ollama",
    protocol: "openai",
    baseUrl: "http://localhost:11434/v1",
    defaultModel: "llama3.2",
    models: ["llama3.2", "qwen2.5", "deepseek-r1"],
    hint: "Any OpenAI-compatible URL or local Ollama",
  },
];

interface ByokMessage {
  role: "user" | "assistant";
  content: string;
  ts: number;
  model?: string;
  usageText?: string;
}

interface ByokThread {
  id: string;
  title: string;
  presetId: string;
  model: string;
  updatedAt: number;
  messages: ByokMessage[];
}

interface ByokConfig {
  presetId: string;
  keys: Record<string, string>;
  baseUrls: Record<string, string>;
  models: Record<string, string>;
  systemPrompt: string;
}

interface ByokRustResponse {
  content: string;
  model: string;
  usageText?: string | null;
}

export interface PrimeProCallbacks {
  rerender: () => void;
  showToast: (text: string) => void;
  openExternalUrl: (url: string) => void;
  saveToNotebook: (title: string, content: string) => Promise<void>;
  savePromptTemplate?: (title: string, shortcut: string, content: string) => Promise<void>;
  usePromptInBroadcast?: (prompt: string) => void;
  refreshState?: () => Promise<void>;
  openPrivacyLock: () => void;
  openAddAccount: () => void;
  syncOverlay: () => void;
  onLanguageChange?: (lang: "en" | "bn") => void;
}

const STORAGE_ONBOARDED = "museprime_onboarded_v1";
const STORAGE_BYOK_CFG = "museprime_byok_config_v1";
const STORAGE_BYOK_THREADS = "museprime_byok_threads_v1";
const STORAGE_VAULT_CACHE = "museprime_prompt_vault_cache_v1";

let activeModal: PrimeProModalKind = null;
let guideStep = 0; // 0: How It Works, 1: FAQ, 2: VPN & Proxy, 3: Power Tools
let byokConfigOpen = false;
let byokSending = false;
let byokDraft = "";
let byokError = "";
let byokActiveThreadId: string | null = null;
let byokConfig: ByokConfig = {
  presetId: "gemini",
  keys: {},
  baseUrls: {},
  models: {},
  systemPrompt: "",
};
let byokThreads: ByokThread[] = [];

// Bug report & live fix status state
interface LiveFixItem {
  id: string;
  title: string;
  status: string;
  version?: string | null;
  note?: string | null;
  date?: string | null;
}
interface LiveFixStatusResponse {
  updatedAt: string;
  latestVersion: string;
  webhookEnabled: boolean;
  items: LiveFixItem[];
}
interface CommunityReportResponse {
  delivered: boolean;
  configured: boolean;
  message: string;
}
interface LivePromptVaultItem {
  id: string;
  title: string;
  category: string;
  badge?: string | null;
  description: string;
  prompt: string;
}
interface LivePromptVaultResponse {
  updatedAt: string;
  announcement?: string | null;
  items: LivePromptVaultItem[];
}

let bugViewTab: "send" | "status" = "send";
let bugKind: "bug" | "feature" = "bug";
let bugTitle = "";
let bugDetails = "";
let bugContact = "";
let bugScreenshotBase64 = "";
let bugScreenshotPreview = "";
let bugScreenshotName = "";
let bugSending = false;
let bugFeedbackMsg = "";
let bugFeedbackIsError = false;
let liveStatusLoading = false;
let liveStatusError = "";
let liveStatusData: LiveFixStatusResponse | null = null;

// Live Prompt & Skill Vault state
let vaultLoading = false;
let vaultError = "";
let vaultData: LivePromptVaultResponse | null = null;
let vaultCategory = "all";
let vaultQuery = "";

// 1-Tap Workspace Backup & Restore state
let backupTab: "export" | "import" = "export";
let backupPass = "";
let backupImportText = "";
let backupBusy = false;
let backupMsg = "";
let backupIsError = false;
let lastExportedBundle = "";

function escapeHtml(raw: string): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getPreset(id: string): ByokPreset {
  return BYOK_PRESETS.find((p) => p.id === id) ?? BYOK_PRESETS[0];
}

function saveByokState(): void {
  try {
    window.localStorage.setItem(STORAGE_BYOK_CFG, JSON.stringify(byokConfig));
    window.localStorage.setItem(STORAGE_BYOK_THREADS, JSON.stringify(byokThreads.slice(0, 30)));
  } catch {
    // ignore quota errors
  }
}

export function initPrimeProState(): void {
  try {
    const rawCfg = window.localStorage.getItem(STORAGE_BYOK_CFG);
    if (rawCfg) {
      const parsed = JSON.parse(rawCfg) as Partial<ByokConfig>;
      if (parsed && typeof parsed === "object") {
        byokConfig = {
          presetId: typeof parsed.presetId === "string" ? parsed.presetId : "gemini",
          keys: parsed.keys && typeof parsed.keys === "object" ? parsed.keys : {},
          baseUrls: parsed.baseUrls && typeof parsed.baseUrls === "object" ? parsed.baseUrls : {},
          models: parsed.models && typeof parsed.models === "object" ? parsed.models : {},
          systemPrompt: typeof parsed.systemPrompt === "string" ? parsed.systemPrompt : "",
        };
      }
    }
    const rawThreads = window.localStorage.getItem(STORAGE_BYOK_THREADS);
    if (rawThreads) {
      const parsed = JSON.parse(rawThreads) as ByokThread[];
      if (Array.isArray(parsed)) {
        byokThreads = parsed.slice(0, 30);
        if (byokThreads.length > 0 && !byokActiveThreadId) {
          byokActiveThreadId = byokThreads[0].id;
        }
      }
    }
    if (window.localStorage.getItem(STORAGE_ONBOARDED) !== "1") {
      activeModal = "guide";
      guideStep = 0;
    }
  } catch {
    // ignore storage errors
  }
}

export function isPrimeProModalOpen(): boolean {
  return activeModal !== null;
}

export function openPrimeProModal(kind: Exclude<PrimeProModalKind, null>, initialGuideStep?: number): void {
  activeModal = kind;
  if (kind === "guide" && typeof initialGuideStep === "number") {
    guideStep = Math.max(0, Math.min(3, initialGuideStep));
  }
  if (kind === "byok") {
    const preset = getPreset(byokConfig.presetId);
    const hasKey = Boolean((byokConfig.keys[preset.id] || "").trim()) || preset.id === "custom";
    byokConfigOpen = !hasKey;
  }
}

export function closePrimeProModal(): void {
  if (activeModal === "guide") {
    try {
      window.localStorage.setItem(STORAGE_ONBOARDED, "1");
    } catch {
      // ignore
    }
  }
  activeModal = null;
}

function getActiveByokThread(): ByokThread | null {
  if (!byokActiveThreadId) return null;
  return byokThreads.find((t) => t.id === byokActiveThreadId) ?? null;
}

function createByokThread(): ByokThread {
  const preset = getPreset(byokConfig.presetId);
  const model = (byokConfig.models[preset.id] || preset.defaultModel).trim();
  const thread: ByokThread = {
    id: `byok_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: "New API Chat",
    presetId: preset.id,
    model,
    updatedAt: Date.now(),
    messages: [],
  };
  byokThreads.unshift(thread);
  byokThreads = byokThreads.slice(0, 30);
  byokActiveThreadId = thread.id;
  saveByokState();
  return thread;
}

async function loadLiveFixStatus(rerender: () => void): Promise<void> {
  if (liveStatusLoading) return;
  liveStatusLoading = true;
  liveStatusError = "";
  rerender();
  try {
    liveStatusData = await invoke<LiveFixStatusResponse>("fetch_live_fix_status");
  } catch (err) {
    liveStatusError = typeof err === "string" ? err : err instanceof Error ? err.message : String(err);
  } finally {
    liveStatusLoading = false;
    rerender();
  }
}

async function loadLivePromptVault(rerender: () => void, force = false): Promise<void> {
  if (vaultLoading) return;
  if (!vaultData) {
    try {
      const cached = window.localStorage.getItem(STORAGE_VAULT_CACHE);
      if (cached) {
        const parsed = JSON.parse(cached) as LivePromptVaultResponse;
        if (parsed && Array.isArray(parsed.items)) {
          vaultData = parsed;
        }
      }
    } catch {
      // ignore cache parse errors
    }
  }
  if (!force && vaultData && vaultData.items.length > 0 && !vaultError) {
    // Still refresh silently in background so newly pushed prompts appear live
  }
  vaultLoading = true;
  vaultError = "";
  rerender();
  try {
    const res = await invoke<LivePromptVaultResponse>("fetch_live_prompt_vault");
    vaultData = res;
    try {
      window.localStorage.setItem(STORAGE_VAULT_CACHE, JSON.stringify(res));
    } catch {
      // ignore storage quota
    }
  } catch (err) {
    if (!vaultData) {
      vaultError = typeof err === "string" ? err : err instanceof Error ? err.message : String(err);
    }
  } finally {
    vaultLoading = false;
    rerender();
  }
}

function formatAppDiagnostics(state: ManagerSnapshot): string {
  const appVer = APP_VERSION;
  const plat = state.platform || navigator.platform || "unknown";
  const theme = document.documentElement.dataset.theme || "system";
  const lang = navigator.language || "en";
  const accCount = state.accounts.length;
  const provCount = state.providers.filter((p) => p.enabled).length;
  const vp = `${window.innerWidth}x${window.innerHeight}`;
  return [
    `App: MusePrime v${appVer}`,
    `Platform: ${plat}`,
    `Accounts: ${accCount} (${provCount} platforms enabled)`,
    `Theme / Lang: ${theme} / ${lang}`,
    `Viewport: ${vp}`,
    `User-Agent: ${navigator.userAgent}`,
  ].join("\n");
}

function buildGithubIssueUrl(state: ManagerSnapshot): string {
  const isBug = bugKind === "bug";
  const titleText =
    bugTitle.trim() ||
    (isBug ? "[Bug] Issue in MusePrime" : "[Feature] Suggestion for MusePrime");
  const detailsText =
    bugDetails.trim() ||
    (isBug
      ? "Steps to reproduce:\n1. \n2. \n\nExpected behavior:\n\nActual behavior:\n"
      : "Describe the feature you would like to see:\n");
  const body = `${detailsText}\n\n---\n### Diagnostics (Auto-collected · No Private Data)\n\`\`\`\n${formatAppDiagnostics(state)}\n\`\`\`\n`;
  const labels = isBug ? "bug" : "enhancement";
  return `https://github.com/shihabx01/museprime/issues/new?labels=${encodeURIComponent(labels)}&title=${encodeURIComponent(titleText)}&body=${encodeURIComponent(body)}`;
}

// ---------------------------------------------------------------------------
// Renderers
// ---------------------------------------------------------------------------

function renderGuideModal(): string {
  const isFirstVisit = (() => {
    try {
      return window.localStorage.getItem(STORAGE_ONBOARDED) !== "1";
    } catch {
      return false;
    }
  })();
  const isBn = getLanguage() === "bn";

  const steps = [
    {
      tab: tr("1. How It Works", "১. কীভাবে কাজ করে"),
      title: tr(
        "Welcome to MusePrime — 100% Free & Local",
        "MusePrime-এ স্বাগতম — ১০০% ফ্রি ও নিরাপদ"
      ),
      body: `
        <div class="pp-callout pp-callout-blue">
          <strong>${tr("No MusePrime account needed:", "আলাদা MusePrime অ্যাকাউন্ট লাগে না:")}</strong>
          ${tr(
            "Everything stays <b>100% locally on this device</b>. Your PC accounts do <b>NOT</b> automatically sync to your phone unless you manually export/import an encrypted backup.",
            "সব ডেটা <b>সম্পূর্ণ আপনার এই ডিভাইসেই লোকালি</b> থাকে। পিসির অ্যাকাউন্ট ফোনে অটো-সিঙ্ক হয় <b>না</b> (চাইলে ম্যানুয়ালি এনক্রিপ্টেড ব্যাকআপ এক্সপোর্ট/ইমপোর্ট করতে পারেন)।"
          )}
        </div>
        <div class="pp-callout pp-callout-amber">
          <strong>${tr("Multi-account isolation vs Free limits:", "মাল্টি-অ্যাকাউন্ট বনাম ফ্রি লিমিট:")}</strong>
          ${tr(
            "MusePrime lets you keep <b>unlimited</b> accounts logged in inside isolated containers and switch in 1 tap. It does <b>NOT</b> auto-create accounts or hack paid quotas.",
            "MusePrime আপনাকে <b>আনলিমিটেড</b> অ্যাকাউন্ট আলাদা কন্টেইনারে লগইন করে ১-ট্যাপে সুইচ করতে দেয়। এটি অটো-অ্যাকাউন্ট বানায় না বা পেইড কোটা হ্যাক করে না।"
          )}
        </div>
        <div class="pp-steps-list">
          <div class="pp-step-row"><span class="pp-step-num">1</span><div><b>${tr('Tap "+ Add Account"', '"+ Add Account" ট্যাপ করুন')}</b> ${tr("and choose Muse, ChatGPT, Gemini, Claude, DeepSeek, or Grok.", "এবং Muse, ChatGPT, Gemini, Claude, DeepSeek বা Grok বেছে নিন।")}</div></div>
          <div class="pp-step-row"><span class="pp-step-num">2</span><div><b>${tr("Sign in on the official page", "অফিশিয়াল পেজে লগইন করুন")}</b> — ${tr("your password is never seen or stored by MusePrime.", "আপনার পাসওয়ার্ড MusePrime কখনো দেখে বা রাখে না।")}</div></div>
          <div class="pp-step-row"><span class="pp-step-num">3</span><div><b>${tr("Switch in 1 tap", "১-ট্যাপে সুইচ করুন")}</b> ${tr("whenever a free limit runs out — no logout needed!", "যখনই ফ্রি লিমিট শেষ হবে — লগআউট করার দরকার নেই!")}</div></div>
        </div>
      `,
    },
    {
      tab: tr("2. FAQ", "২. FAQ (সাধারণ প্রশ্ন)"),
      title: tr("Frequently Asked Questions", "সাধারণ প্রশ্ন ও সমাধান"),
      body: `
        <div class="pp-steps-list">
          <div class="pp-step-row"><span class="pp-step-num">Q</span><div><b>${tr("How to create Muse / Gmail accounts without Waiting List?", "Waiting List ছাড়া কীভাবে Muse / Gmail অ্যাকাউন্ট খুলব?")}</b><br/>${tr("Open <b>Chrome Incognito</b> + turn on <b>Proton VPN (Japan)</b>. Avoid <b>Urban VPN</b> — it frequently triggers the Muse waiting list.", "<b>Chrome Incognito</b> খুলুন + <b>Proton VPN (Japan)</b> চালু করুন। <b>Urban VPN</b> এড়িয়ে চলুন — এতে প্রায়ই Muse waiting list আসে।")}</div></div>
          <div class="pp-step-row"><span class="pp-step-num">Q</span><div><b>${tr("Why is a site asking for card verification?", "কার্ড ভেরিফিকেশন কেন চায়?")}</b><br/>${tr("Any card prompt comes from the <b>AI service itself</b> (Google / Claude / Muse), <b>never</b> from MusePrime. MusePrime is 100% free.", "কার্ড চাইলে সেটা সরাসরি <b>AI সার্ভিস</b> (Google / Claude / Muse) চায় — <b>কখনোই MusePrime না</b>। MusePrime ১০০% ফ্রি।")}</div></div>
          <div class="pp-step-row"><span class="pp-step-num">Q</span><div><b>${tr('Is seeing "Upgrade" or "Free plan" normal?', '"Upgrade" বা "Free plan" দেখা কি স্বাভাবিক?')}</b><br/>${tr("Yes! Every AI account keeps its own official plan. Add multiple accounts and switch when one reaches its free limit.", "হ্যাঁ! প্রতিটি AI অ্যাকাউন্টে তার নিজস্ব প্ল্যান থাকে। ফ্রি লিমিট শেষ হলে অন্য অ্যাকাউন্টে সুইচ করুন।")}</div></div>
          <div class="pp-step-row"><span class="pp-step-num">Q</span><div><b>${tr("Same account on PC and phone = same limit?", "একই অ্যাকাউন্ট পিসি ও ফোনে ব্যবহার করলে লিমিট কি একই?")}</b><br/>${tr("Yes — AI limits belong to your account on the provider's server, so using the same login shares that limit everywhere.", "হ্যাঁ — লিমিট AI কোম্পানির সার্ভারে আপনার অ্যাকাউন্টের সাথে যুক্ত, তাই সব ডিভাইসে একই লিমিট শেয়ার হয়।")}</div></div>
        </div>
      `,
    },
    {
      tab: tr("3. VPN & Proxy", "৩. VPN ও প্রক্সি"),
      title: tr("Country Block, VPN & Multi-Account IP Safety", "কান্ট্রি ব্লক, VPN ও প্রক্সি সেটআপ"),
      body: `
        <div class="pp-callout pp-callout-blue">
          <strong>${tr('"Not available in your country" (e.g. Muse in Bangladesh)?', '"Not available in your country" দেখাচ্ছে?')}</strong><br/>
          ${tr("Turn on <b>Proton VPN (Japan)</b> or Cloudflare WARP, <b>OR</b> assign a dedicated proxy inside MusePrime per account.", "<b>Proton VPN (Japan)</b> চালু করুন, অথবা প্রতিটি অ্যাকাউন্টে আলাদা প্রক্সি বসিয়ে নিন।")}
        </div>
        <div class="pp-steps-list">
          <div class="pp-step-row"><span class="pp-step-num">1</span><div>${tr("Open <b>+ Add Account → Advanced options</b> (or edit an existing account).", "<b>+ Add Account → Advanced options</b> খুলুন।")}</div></div>
          <div class="pp-step-row"><span class="pp-step-num">2</span><div>${tr("Paste a per-account proxy: <code>http://user:pass@ip:port</code>, <code>socks5://ip:port</code>, or add nodes in <b>Proxies</b>.", "প্রক্সি বসান: <code>http://user:pass@ip:port</code> বা <code>socks5://ip:port</code>।")}</div></div>
          <div class="pp-step-row"><span class="pp-step-num">3</span><div>${tr("Optionally set a <b>Custom Timezone</b> (e.g. <code>Asia/Tokyo</code>) to match your VPN/proxy.", "VPN-এর সাথে মিলিয়ে <b>Custom Timezone</b> (যেমন <code>Asia/Tokyo</code>) দিতে পারেন।")}</div></div>
          <div class="pp-step-row"><span class="pp-step-num">4</span><div>${tr("<b>Session expired?</b> Tap <b>↻ Reload</b> on any account card to refresh &amp; re-login cleanly.", "<b>সেশন এক্সপায়ার হলে</b> কার্ডের <b>↻ Reload</b> বাটনে ট্যাপ করুন।")}</div></div>
        </div>
      `,
    },
    {
      tab: tr("4. Power Tools", "৪. পাওয়ার টুলস"),
      title: tr("Pro Tools Built Right Into MusePrime", "MusePrime-এর দারুণ সব ফিচার"),
      body: `
        <div class="pp-feature-grid">
          <div class="pp-feature-item">
            <div class="pp-feature-title">✏️ ${tr("1-Tap Rename", "১-ট্যাপে রিনেম")}</div>
            <div class="pp-feature-desc">${tr("Tap the pencil icon on any account card to give it a clear label like Muse #1 or Work Claude.", "যেকোনো অ্যাকাউন্ট কার্ডের পেন্সিল আইকনে ট্যাপ করে সহজ নাম দিন।")}</div>
          </div>
          <div class="pp-feature-item">
            <div class="pp-feature-title">📡 ${tr("Broadcast & Compare", "ব্রডকাস্ট ও তুলনা")}</div>
            <div class="pp-feature-desc">${tr("Send 1 prompt to multiple AI accounts at once and compare answers side-by-side.", "একই প্রম্পট একসাথে একাধিক AI-তে পাঠিয়ে উত্তর তুলনা করুন।")}</div>
          </div>
          <div class="pp-feature-item">
            <div class="pp-feature-title">🔒 ${tr("Privacy PIN Lock", "PIN লক")}</div>
            <div class="pp-feature-desc">${tr("Protect all logged-in sessions locally with a 4-digit SHA-256 PIN lock.", "৪-সংখ্যার লোকাল PIN দিয়ে সব সেশন সুরক্ষিত রাখুন।")}</div>
          </div>
          <div class="pp-feature-item">
            <div class="pp-feature-title">💾 ${tr("Backup & Vault", "ব্যাকআপ ও ভল্ট")}</div>
            <div class="pp-feature-desc">${tr("Export encrypted backups to move between PC and phone, and browse ready-to-use prompts.", "পিসি-ফোনে নিতে এনক্রিপ্টেড ব্যাকআপ নিন এবং রেডি প্রম্পট ব্যবহার করুন।")}</div>
          </div>
        </div>
      `,
    },
  ];
  const current = steps[guideStep] ?? steps[0];

  return `
    <div class="ph-modal-backdrop" data-pp-backdrop="1">
      <div class="ph-modal-card pp-modal-wide" role="dialog" aria-modal="true" aria-label="MusePrime Guide & FAQ">
        <div class="pp-modal-head">
          <div class="pp-modal-brand">
            <img src="/museprime-logo-rounded.png" alt="MusePrime" class="pp-mini-logo" />
            <div>
              <div class="ph-modal-title">${isFirstVisit ? tr("Welcome to MusePrime", "MusePrime-এ স্বাগতম") : tr("Quick Guide & FAQ", "গাইড ও FAQ")}</div>
              <div class="ph-modal-sub">${tr("Everything you need in 30 seconds", "৩০ সেকেন্ডে সব কিছু জানুন")}</div>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <button class="ph-lang-toggle" data-pp-toggle-lang="1" type="button" title="Switch English / বাংলা">${isBn ? "EN" : "বাংলা"}</button>
            <button class="pp-close-btn" data-pp-close="1" aria-label="Close" type="button">✕</button>
          </div>
        </div>

        <div class="pp-tabs-row">
          ${steps
            .map(
              (s, idx) => `
            <button class="pp-tab-btn ${guideStep === idx ? "active" : ""}" data-pp-guide-step="${idx}" type="button">${escapeHtml(s.tab)}</button>
          `
            )
            .join("")}
        </div>

        <div class="pp-modal-body">
          <h3 class="pp-step-heading">${escapeHtml(current.title)}</h3>
          ${current.body}
        </div>

        <div class="pp-modal-foot">
          <button class="ph-btn ph-btn-ghost" data-pp-open-modal="security" type="button">🔒 ${tr("Privacy & Trust", "প্রাইভেসি")}</button>
          <div class="pp-foot-right">
            ${guideStep > 0 ? `<button class="ph-btn ph-btn-ghost" data-pp-guide-step="${guideStep - 1}" type="button">${tr("Back", "পেছনে")}</button>` : ""}
            ${
              guideStep < steps.length - 1
                ? `<button class="ph-btn ph-btn-primary" data-pp-guide-step="${guideStep + 1}" type="button">${tr("Next →", "পরবর্তী →")}</button>`
                : `<button class="ph-btn ph-btn-primary" data-pp-finish-guide="1" type="button">${tr("Get Started 🚀", "শুরু করুন 🚀")}</button>`
            }
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderSecurityModal(state: ManagerSnapshot, pinEnabled: boolean): string {
  const totalAccounts = state.accounts.length;
  const savedKeysCount = Object.values(byokConfig.keys).filter((k) => Boolean(k?.trim())).length;

  return `
    <div class="ph-modal-backdrop" data-pp-backdrop="1">
      <div class="ph-modal-card pp-modal-wide" role="dialog" aria-modal="true" aria-label="Privacy & Security Center">
        <div class="pp-modal-head">
          <div class="pp-modal-brand">
            <span class="pp-shield-badge">🔒</span>
            <div>
              <div class="ph-modal-title">Privacy &amp; Security Trust Center</div>
              <div class="ph-modal-sub">Why your Gmail &amp; AI sessions stay 100% safe in MusePrime</div>
            </div>
          </div>
          <button class="pp-close-btn" data-pp-close="1" aria-label="Close" type="button">✕</button>
        </div>

        <div class="pp-modal-body">
          <div class="pp-trust-banner">
            <div class="pp-trust-pill is-green">✓ 100% Local-First</div>
            <div class="pp-trust-pill is-green">✓ Zero Ads / Zero Tracking</div>
            <div class="pp-trust-pill is-blue">✓ Open Source (Apache-2.0)</div>
          </div>

          <div class="pp-check-card">
            <div class="pp-check-title">Your Device Security Status</div>
            <div class="pp-check-row">
              <span><b>Privacy PIN Lock</b> (protects open sessions)</span>
              <span class="pp-status-chip ${pinEnabled ? "is-ok" : "is-warn"}">${pinEnabled ? "Enabled" : "Off"}</span>
            </div>
            <div class="pp-check-row">
              <span><b>Isolated Account Containers</b> (OS sandboxed storage)</span>
              <span class="pp-status-chip is-ok">${totalAccounts} isolated</span>
            </div>
            <div class="pp-check-row">
              <span><b>BYOK API Keys</b> (stored strictly in local device storage)</span>
              <span class="pp-status-chip is-ok">${savedKeysCount} local key${savedKeysCount === 1 ? "" : "s"}</span>
            </div>
          </div>

          <div class="pp-steps-list">
            <div class="pp-step-row"><span class="pp-step-num">1</span><div><b>No MusePrime Login Server:</b> Your Gmail, passwords, and session cookies NEVER touch any developer server. You log in directly on the official Google / Muse / OpenAI / Anthropic web page inside an OS-isolated WebView.</div></div>
            <div class="pp-step-row"><span class="pp-step-num">2</span><div><b>Real Container Isolation:</b> Every account uses its own separate WebView profile folder (WebView2 on Windows, WebKitGTK on Linux, WKWebView on macOS/iOS, MULTI_PROFILE on Android) — cookies never leak across accounts.</div></div>
            <div class="pp-step-row"><span class="pp-step-num">3</span><div><b>Publicly Verifiable Builds:</b> Every release APK, MSI, DEB, AppImage, DMG &amp; IPA is built transparently by GitHub Actions from public source code.</div></div>
          </div>

          <div class="pp-links-row">
            <button class="ph-btn ph-btn-ghost" data-pp-ext="https://github.com/shihabx01/museprime" type="button">Inspect Source Code ↗</button>
            <button class="ph-btn ph-btn-ghost" data-pp-ext="https://github.com/shihabx01/museprime/actions" type="button">GitHub Build Logs ↗</button>
            <button class="ph-btn ph-btn-ghost" data-pp-ext="https://github.com/shihabx01/museprime/blob/main/SECURITY.md" type="button">Security Policy ↗</button>
          </div>
        </div>

        <div class="pp-modal-foot">
          <button class="ph-btn ph-btn-ghost" data-pp-action-lock="1" type="button">${pinEnabled ? "Manage PIN Lock" : "Enable PIN Lock"}</button>
          <button class="ph-btn ph-btn-primary" data-pp-close="1" type="button">Got it</button>
        </div>
      </div>
    </div>
  `;
}

function renderBugModal(state: ManagerSnapshot): string {
  const diagPreview = formatAppDiagnostics(state);
  const fixedCount = liveStatusData?.items.filter((i) => i.status === "fixed").length ?? 0;

  return `
    <div class="ph-modal-backdrop" data-pp-backdrop="1">
      <div class="ph-modal-card pp-modal-wide" role="dialog" aria-modal="true" aria-label="Direct Report & Live Fix Status">
        <div class="pp-modal-head">
          <div class="pp-modal-brand">
            <span class="pp-shield-badge">🐞</span>
            <div>
              <div class="ph-modal-title">Direct Report &amp; Live Fix Status</div>
              <div class="ph-modal-sub">Send bugs or ideas directly — no GitHub login needed · Track fixes live</div>
            </div>
          </div>
          <button class="pp-close-btn" data-pp-close="1" aria-label="Close" type="button">✕</button>
        </div>

        <div class="pp-tabs-row">
          <button class="pp-tab-btn ${bugViewTab === "send" ? "active" : ""}" data-pp-bug-view="send" type="button">📝 Send Report</button>
          <button class="pp-tab-btn ${bugViewTab === "status" ? "active" : ""}" data-pp-bug-view="status" type="button">📊 Live Fix Status${fixedCount > 0 ? ` (${fixedCount} Fixed)` : ""}</button>
        </div>

        ${
          bugViewTab === "send"
            ? `
          <div class="pp-modal-body">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
              <div class="pp-tabs-row" style="padding:0;flex:1 1 auto;">
                <button class="pp-tab-btn ${bugKind === "bug" ? "active" : ""}" data-pp-bug-kind="bug" type="button">🐞 ${tr("Bug Report", "বাগ রিপোর্ট")}</button>
                <button class="pp-tab-btn ${bugKind === "feature" ? "active" : ""}" data-pp-bug-kind="feature" type="button">✨ ${tr("Feature Idea", "ফিচার আইডিয়া")}</button>
              </div>
              <button class="ph-btn ph-btn-ghost pp-btn-sm" data-pp-open-faq="1" type="button">📖 ${tr("Read FAQ first →", "আগে FAQ পড়ুন →")}</button>
            </div>

            ${
              bugFeedbackMsg
                ? `<div class="${bugFeedbackIsError ? "pp-error-banner" : "pp-callout pp-callout-blue"}" style="margin:0;">${escapeHtml(bugFeedbackMsg)}</div>`
                : ""
            }

            <label class="pp-field">
              <span class="pp-field-label">${tr("Short Summary (বাংলা বা English)", "সংক্ষিপ্ত শিরোনাম (বাংলা বা English)")}</span>
              <input id="pp-bug-title" class="pp-input" type="text" placeholder="${bugKind === "bug" ? tr("e.g. File download issue / Login redirect / Slow load", "যেমন: ফাইল সেভ হচ্ছে না / লগইন সমস্যা") : tr("e.g. Add custom shortcut or new platform preset", "যেমন: নতুন শর্টকাট বা ফিচার")}" value="${escapeHtml(bugTitle)}" />
            </label>

            <label class="pp-field">
              <span class="pp-field-label">${tr("Details (কী সমস্যা হচ্ছে বা কী ফিচার চান)", "বিস্তারিত (কী সমস্যা হচ্ছে বা কী ফিচার চান)")}</span>
              <textarea id="pp-bug-details" class="pp-textarea" rows="3" placeholder="${bugKind === "bug" ? tr("Tell us which platform (Muse / ChatGPT / Claude / Gemini) and what happened...", "কোন প্ল্যাটফর্ম ও কী সমস্যা হয়েছে লিখুন...") : tr("Describe how this feature would help you...", "এই ফিচারটি কীভাবে সাহায্য করবে লিখুন...")}">${escapeHtml(bugDetails)}</textarea>
            </label>

            <label class="pp-field">
              <span class="pp-field-label">${tr("Your Name / Telegram / Facebook (Optional — so we can reply)", "আপনার নাম / Telegram / Facebook (ঐচ্ছিক)")}</span>
              <input id="pp-bug-contact" class="pp-input" type="text" placeholder="e.g. @username or your name" value="${escapeHtml(bugContact)}" />
            </label>

            <div class="pp-field">
              <span class="pp-field-label">${tr("Screenshot (Optional — helps us fix faster)", "স্ক্রিনশট (ঐচ্ছিক — দ্রুত সমাধানের জন্য)")}</span>
              <input id="pp-bug-screenshot" type="file" accept="image/*" hidden />
              <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                <button class="ph-btn ph-btn-ghost pp-btn-sm" id="pp-bug-pick-img" type="button">📷 ${bugScreenshotPreview ? tr("Change Screenshot", "স্ক্রিনশট বদলান") : tr("Attach Screenshot", "স্ক্রিনশট যোগ করুন")}</button>
                ${
                  bugScreenshotPreview
                    ? `
                  <div style="display:inline-flex;align-items:center;gap:8px;padding:4px 8px;border-radius:10px;border:1px solid var(--ph-border-strong);background:var(--ph-surface-2,rgba(148,163,184,0.1));">
                    <img src="${escapeHtml(bugScreenshotPreview)}" alt="Screenshot preview" style="width:40px;height:40px;object-fit:cover;border-radius:6px;" />
                    <span style="font-size:11.5px;max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(bugScreenshotName || "screenshot.jpg")}</span>
                    <button class="pp-close-btn" id="pp-bug-remove-img" type="button" aria-label="Remove screenshot" style="width:22px;height:22px;font-size:11px;">✕</button>
                  </div>
                `
                    : `<span style="font-size:11.5px;opacity:0.7;">${tr("Auto-compressed JPEG (max 1280px)", "স্বয়ংক্রিয়ভাবে কম্প্রেসড JPEG")}</span>`
                }
              </div>
            </div>

            <details class="pp-diag-details">
              <summary>
                <span>🔒 Safe device info auto-attached (Zero passwords/cookies)</span>
                <span>▾</span>
              </summary>
              <pre class="pp-diag-pre">${escapeHtml(diagPreview)}</pre>
            </details>
          </div>

          <div class="pp-modal-foot">
            <button class="ph-btn ph-btn-ghost pp-btn-sm" data-pp-bug-copy="1" type="button">📋 Copy</button>
            <button class="ph-btn ph-btn-ghost pp-btn-sm" data-pp-bug-submit="1" type="button">GitHub ↗</button>
            <div class="pp-foot-right">
              <button class="ph-btn ph-btn-primary" data-pp-bug-direct="1" type="button" ${bugSending ? "disabled" : ""}>${bugSending ? "Sending..." : "🚀 Send Directly"}</button>
            </div>
          </div>
        `
            : `
          <div class="pp-modal-body">
            <div class="pp-status-bar">
              <span>${
                liveStatusData
                  ? `Latest: <strong>${escapeHtml(liveStatusData.latestVersion)}</strong> · Updated ${escapeHtml(liveStatusData.updatedAt)}`
                  : "Live community bug fixes & upcoming roadmap"
              }</span>
              <button class="ph-btn ph-btn-ghost pp-btn-sm" data-pp-status-refresh="1" type="button" ${liveStatusLoading ? "disabled" : ""}>${liveStatusLoading ? "Loading..." : "↻ Refresh"}</button>
            </div>

            ${
              liveStatusError
                ? `<div class="pp-error-banner" style="margin:0;">${escapeHtml(liveStatusError)}</div>`
                : liveStatusLoading && !liveStatusData
                  ? `<div class="pp-callout pp-callout-blue">Loading live fix tracker from MusePrime...</div>`
                  : liveStatusData && liveStatusData.items.length > 0
                    ? `
                      <div class="pp-fix-list">
                        ${liveStatusData.items
                          .map((item) => {
                            const badgeCls =
                              item.status === "fixed"
                                ? "is-fixed"
                                : item.status === "in_progress"
                                  ? "is-wip"
                                  : "is-planned";
                            const badgeLabel =
                              item.status === "fixed"
                                ? `✅ Fixed${item.version ? ` · ${item.version}` : ""}`
                                : item.status === "in_progress"
                                  ? "🔧 Fixing Now"
                                  : "🗓️ Planned";
                            return `
                              <div class="pp-fix-card">
                                <div class="pp-fix-top">
                                  <span class="pp-fix-title">${escapeHtml(item.title)}</span>
                                  <span class="pp-fix-badge ${badgeCls}">${escapeHtml(badgeLabel)}</span>
                                </div>
                                ${item.note ? `<div class="pp-fix-note">${escapeHtml(item.note)}</div>` : ""}
                              </div>
                            `;
                          })
                          .join("")}
                      </div>
                    `
                    : `<div class="pp-callout pp-callout-blue">Tap Refresh to load the latest fix tracker.</div>`
            }
          </div>

          <div class="pp-modal-foot">
            <button class="ph-btn ph-btn-ghost" data-pp-bug-view="send" type="button">← Submit New Report</button>
            <button class="ph-btn ph-btn-primary" data-pp-close="1" type="button">Done</button>
          </div>
        `
        }
      </div>
    </div>
  `;
}

function renderByokModal(): string {
  const preset = getPreset(byokConfig.presetId);
  const currentKey = byokConfig.keys[preset.id] || "";
  const currentBase = byokConfig.baseUrls[preset.id] || preset.baseUrl;
  const currentModel = byokConfig.models[preset.id] || preset.defaultModel;
  const activeThread = getActiveByokThread();
  const messages = activeThread?.messages ?? [];

  return `
    <div class="ph-modal-backdrop" data-pp-backdrop="1">
      <div class="ph-modal-card pp-byok-shell" role="dialog" aria-modal="true" aria-label="BYOK API Studio">
        <div class="pp-modal-head">
          <div class="pp-modal-brand">
            <span class="pp-shield-badge">⚡</span>
            <div>
              <div class="ph-modal-title">BYOK API Studio</div>
              <div class="ph-modal-sub">Direct API chat with your own key · Local-only · Multi-thread Continue Chat</div>
            </div>
          </div>
          <div class="pp-head-actions">
            <button class="ph-btn ph-btn-ghost pp-btn-sm ${byokConfigOpen ? "is-active-chip" : ""}" data-pp-byok-toggle-cfg="1" type="button">🔑 API Setup</button>
            <button class="ph-btn ph-btn-ghost pp-btn-sm" data-pp-byok-new="1" type="button">+ New Chat</button>
            <button class="pp-close-btn" data-pp-close="1" aria-label="Close" type="button">✕</button>
          </div>
        </div>

        <div class="pp-byok-provider-bar">
          ${BYOK_PRESETS.map(
            (p) => `
            <button class="pp-provider-pill ${byokConfig.presetId === p.id ? "active" : ""}" data-pp-byok-preset="${escapeHtml(p.id)}" type="button">
              <span>${escapeHtml(p.name)}</span>
              ${p.freeTier ? `<span class="pp-free-dot">Free tier</span>` : ""}
            </button>
          `
          ).join("")}
        </div>

        ${
          byokConfigOpen
            ? `
          <div class="pp-byok-cfg-panel">
            <div class="pp-cfg-grid">
              <label class="pp-field">
                <span class="pp-field-label">${escapeHtml(preset.name)} API Key <span class="pp-hint">(${escapeHtml(preset.hint)})</span></span>
                <input id="pp-byok-key" class="pp-input" type="password" autocomplete="off" placeholder="${preset.id === "custom" ? "Optional for local Ollama" : "Paste your API key (saved locally only)"}" value="${escapeHtml(currentKey)}" />
              </label>
              <label class="pp-field">
                <span class="pp-field-label">Model ID</span>
                <input id="pp-byok-model" class="pp-input" type="text" list="pp-byok-model-list" placeholder="${escapeHtml(preset.defaultModel)}" value="${escapeHtml(currentModel)}" />
                <datalist id="pp-byok-model-list">
                  ${preset.models.map((m) => `<option value="${escapeHtml(m)}"></option>`).join("")}
                </datalist>
              </label>
              <label class="pp-field">
                <span class="pp-field-label">API Base URL</span>
                <input id="pp-byok-base" class="pp-input" type="text" value="${escapeHtml(currentBase)}" />
              </label>
              <label class="pp-field">
                <span class="pp-field-label">System Prompt (Optional)</span>
                <input id="pp-byok-sys" class="pp-input" type="text" placeholder="e.g. Answer concisely in Bangla or English" value="${escapeHtml(byokConfig.systemPrompt)}" />
              </label>
            </div>
            <div class="pp-cfg-foot">
              <span class="pp-cfg-note">🔒 Keys never leave your device — requests go straight from MusePrime to ${escapeHtml(preset.name)}.</span>
              <button class="ph-btn ph-btn-primary pp-btn-sm" data-pp-byok-save-cfg="1" type="button">Save &amp; Ready</button>
            </div>
          </div>
        `
            : ""
        }

        <div class="pp-byok-main">
          ${
            byokThreads.length > 0
              ? `
            <div class="pp-byok-threads-strip">
              ${byokThreads
                .slice(0, 12)
                .map(
                  (th) => `
                <div class="pp-thread-chip ${activeThread?.id === th.id ? "active" : ""}">
                  <button class="pp-thread-open" data-pp-byok-thread="${escapeHtml(th.id)}" type="button" title="${escapeHtml(th.title)}">
                    <span class="pp-thread-title">${escapeHtml(th.title)}</span>
                    <span class="pp-thread-count">${th.messages.length}</span>
                  </button>
                  <button class="pp-thread-del" data-pp-byok-del-thread="${escapeHtml(th.id)}" title="Delete chat" type="button">×</button>
                </div>
              `
                )
                .join("")}
            </div>
          `
              : ""
          }

          <div class="pp-byok-messages" id="pp-byok-messages">
            ${
              messages.length === 0
                ? `
              <div class="pp-byok-empty">
                <div class="pp-byok-empty-title">Direct ${escapeHtml(preset.name)} (${escapeHtml(currentModel)})</div>
                <div class="pp-byok-empty-sub">
                  ${currentKey || preset.id === "custom" ? "Ready to chat! Your conversation saves automatically so you can continue anytime." : "Paste your free or paid API key in <b>🔑 API Setup</b> above to start chatting directly — zero rate-limit middleman."}
                </div>
                <div class="pp-quick-prompts">
                  <button class="pp-qp-chip" data-pp-byok-qp="Summarize this concept in 5 clear bullet points:" type="button">✨ 5-Point Summary</button>
                  <button class="pp-qp-chip" data-pp-byok-qp="Write a clean, engaging Facebook post caption in Bangla about:" type="button">📝 Bangla Caption</button>
                  <button class="pp-qp-chip" data-pp-byok-qp="Debug and optimize this code cleanly:" type="button">💻 Debug Code</button>
                </div>
              </div>
            `
                : messages
                    .map(
                      (m, idx) => `
                <div class="pp-msg pp-msg-${m.role}">
                  <div class="pp-msg-meta">
                    <span>${m.role === "user" ? "You" : escapeHtml(m.model || currentModel)}</span>
                    ${m.usageText ? `<span class="pp-msg-usage">${escapeHtml(m.usageText)}</span>` : ""}
                    ${
                      m.role === "assistant"
                        ? `<button class="pp-msg-copy" data-pp-byok-copy="${idx}" type="button">Copy</button>`
                        : ""
                    }
                  </div>
                  <div class="pp-msg-content">${escapeHtml(m.content)}</div>
                </div>
              `
                    )
                    .join("")
            }
            ${byokSending ? `<div class="pp-msg pp-msg-assistant is-loading"><div class="pp-msg-content">Thinking with ${escapeHtml(currentModel)}...</div></div>` : ""}
          </div>

          ${byokError ? `<div class="pp-error-banner">${escapeHtml(byokError)}</div>` : ""}

          <div class="pp-byok-composer">
            <textarea id="pp-byok-input" class="pp-composer-input" rows="2" placeholder="Ask ${escapeHtml(preset.name)} (${escapeHtml(currentModel)}) anything... (Ctrl+Enter to send)" ${byokSending ? "disabled" : ""}>${escapeHtml(byokDraft)}</textarea>
            <div class="pp-composer-actions">
              ${
                messages.length > 0
                  ? `<button class="ph-btn ph-btn-ghost pp-btn-sm" data-pp-byok-save-note="1" type="button">📒 Save to Notes</button>`
                  : `<span class="pp-model-pill">${escapeHtml(preset.name)} · ${escapeHtml(currentModel)}</span>`
              }
              <button class="ph-btn ph-btn-primary pp-btn-sm" data-pp-byok-send="1" type="button" ${byokSending ? "disabled" : ""}>${byokSending ? "Sending..." : "Send →"}</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

const VAULT_CATS: Array<{ id: string; label: string }> = [
  { id: "all", label: "All" },
  { id: "cartoon", label: "🎨 Cartoon & Image" },
  { id: "video", label: "🎬 Reels & Video" },
  { id: "skills", label: "🧠 AI Skills" },
  { id: "social", label: "✍️ Bangla & Social" },
  { id: "dev", label: "💻 Study & Dev" },
];

function renderVaultModal(): string {
  const items = vaultData?.items ?? [];
  const q = vaultQuery.trim().toLowerCase();
  const filtered = items.filter((it) => {
    if (vaultCategory !== "all" && it.category !== vaultCategory) return false;
    if (!q) return true;
    return (
      it.title.toLowerCase().includes(q) ||
      it.description.toLowerCase().includes(q) ||
      it.prompt.toLowerCase().includes(q)
    );
  });

  return `
    <div class="ph-modal-backdrop" data-pp-backdrop="1">
      <div class="ph-modal-card pp-modal-wide" role="dialog" aria-modal="true" aria-label="Live Prompt & Skill Vault">
        <div class="pp-modal-head">
          <div class="pp-modal-brand">
            <span class="pp-shield-badge">✨</span>
            <div>
              <div class="ph-modal-title">Live Prompt &amp; Skill Vault</div>
              <div class="ph-modal-sub">Viral Cartoon prompts &amp; AI Skills · Auto-updated live without app updates</div>
            </div>
          </div>
          <button class="pp-close-btn" data-pp-close="1" aria-label="Close" type="button">✕</button>
        </div>

        <div class="pp-tabs-row">
          ${VAULT_CATS.map(
            (c) => `<button class="pp-tab-btn ${vaultCategory === c.id ? "active" : ""}" data-pp-vault-cat="${c.id}" type="button">${c.label}</button>`
          ).join("")}
        </div>

        <div class="pp-modal-body">
          ${
            vaultData?.announcement
              ? `<div class="pp-callout pp-callout-blue" style="margin:0;">${escapeHtml(vaultData.announcement)}</div>`
              : ""
          }
          <div class="pp-status-bar">
            <input id="pp-vault-search" class="pp-input" type="search" placeholder="Search cartoon, reels, skill, bangla..." value="${escapeHtml(vaultQuery)}" style="flex:1;" />
            <button class="ph-btn ph-btn-ghost pp-btn-sm" data-pp-vault-refresh="1" type="button" ${vaultLoading ? "disabled" : ""}>${vaultLoading ? "Syncing..." : "↻ Live Sync"}</button>
          </div>

          ${
            vaultError
              ? `<div class="pp-error-banner" style="margin:0;">${escapeHtml(vaultError)}</div>`
              : vaultLoading && items.length === 0
                ? `<div class="pp-callout pp-callout-blue">Loading live viral prompts &amp; skills...</div>`
                : filtered.length === 0
                  ? `<div class="pp-callout pp-callout-blue">No matching prompts in this filter. Tap All or Live Sync.</div>`
                  : `
                    <div class="pp-fix-list">
                      ${filtered
                        .map(
                          (it) => `
                            <div class="pp-fix-card">
                              <div class="pp-fix-top">
                                <span class="pp-fix-title">${escapeHtml(it.title)}</span>
                                ${it.badge ? `<span class="pp-fix-badge is-fixed">${escapeHtml(it.badge)}</span>` : ""}
                              </div>
                              <div class="pp-fix-note">${escapeHtml(it.description)}</div>
                              <div class="pp-vault-actions">
                                <button class="ph-btn ph-btn-primary pp-btn-sm" data-pp-vault-copy="${escapeHtml(it.id)}" type="button">📋 Copy</button>
                                <button class="ph-btn ph-btn-ghost pp-btn-sm" data-pp-vault-broadcast="${escapeHtml(it.id)}" type="button">⚡ Broadcast</button>
                                <button class="ph-btn ph-btn-ghost pp-btn-sm" data-pp-vault-save="${escapeHtml(it.id)}" type="button">📥 Save</button>
                              </div>
                            </div>
                          `
                        )
                        .join("")}
                    </div>
                  `
          }
        </div>

        <div class="pp-modal-foot">
          <span style="font-size:11.5px;color:var(--ph-text-muted);">${
            vaultData?.updatedAt ? `Updated ${escapeHtml(vaultData.updatedAt)} · ${items.length} packs` : "Live cloud-synced prompt packs"
          }</span>
          <button class="ph-btn ph-btn-primary" data-pp-close="1" type="button">Done</button>
        </div>
      </div>
    </div>
  `;
}

function renderBackupModal(state: ManagerSnapshot): string {
  return `
    <div class="ph-modal-backdrop" data-pp-backdrop="1">
      <div class="ph-modal-card pp-modal-wide" role="dialog" aria-modal="true" aria-label="Workspace Backup & Restore">
        <div class="pp-modal-head">
          <div class="pp-modal-brand">
            <span class="pp-shield-badge">💾</span>
            <div>
              <div class="ph-modal-title">1-Tap Encrypted Backup &amp; Restore</div>
              <div class="ph-modal-sub">Safely back up all ${state.accounts.length} accounts &amp; sessions locally — zero cloud required</div>
            </div>
          </div>
          <button class="pp-close-btn" data-pp-close="1" aria-label="Close" type="button">✕</button>
        </div>

        <div class="pp-tabs-row">
          <button class="pp-tab-btn ${backupTab === "export" ? "active" : ""}" data-pp-backup-tab="export" type="button">💾 Export Backup</button>
          <button class="pp-tab-btn ${backupTab === "import" ? "active" : ""}" data-pp-backup-tab="import" type="button">📥 Restore Backup</button>
        </div>

        <div class="pp-modal-body">
          ${
            backupMsg
              ? `<div class="${backupIsError ? "pp-error-banner" : "pp-callout pp-callout-blue"}" style="margin:0;">${escapeHtml(backupMsg)}</div>`
              : ""
          }

          <label class="pp-field">
            <span class="pp-field-label">Encryption Passphrase (min 4 characters — remember this!)</span>
            <input id="pp-backup-pass" class="pp-input" type="password" placeholder="e.g. my-secret-2026" value="${escapeHtml(backupPass)}" />
          </label>

          ${
            backupTab === "export"
              ? `
                <div class="pp-callout pp-callout-blue" style="margin:0;">
                  Creates an AES-encrypted backup of your ${state.accounts.length} accounts, custom sites &amp; cookies on your device. Save the downloaded file (or copy code into Telegram Saved Messages) so you never lose your setup when switching phones!
                </div>
                ${
                  lastExportedBundle
                    ? `<button class="ph-btn ph-btn-ghost pp-btn-sm" data-pp-backup-copy-bundle="1" type="button">📋 Copy Encrypted Backup Text</button>`
                    : ""
                }
              `
              : `
                <label class="pp-field">
                  <span class="pp-field-label">Choose .maam / .json backup file</span>
                  <input id="pp-backup-file" class="pp-input" type="file" accept=".maam,.json,.txt,application/json,text/plain" />
                </label>
                <label class="pp-field">
                  <span class="pp-field-label">Or paste encrypted backup text directly</span>
                  <textarea id="pp-backup-text" class="pp-textarea" rows="3" placeholder="Paste your exported MusePrime encrypted backup JSON here...">${escapeHtml(backupImportText)}</textarea>
                </label>
              `
          }
        </div>

        <div class="pp-modal-foot">
          <button class="ph-btn ph-btn-ghost" data-pp-close="1" type="button">Close</button>
          <div class="pp-foot-right">
            ${
              backupTab === "export"
                ? `<button class="ph-btn ph-btn-primary" data-pp-backup-export="1" type="button" ${backupBusy ? "disabled" : ""}>${backupBusy ? "Encrypting..." : "💾 Create Backup"}</button>`
                : `<button class="ph-btn ph-btn-primary" data-pp-backup-import="1" type="button" ${backupBusy ? "disabled" : ""}>${backupBusy ? "Restoring..." : "📥 Restore Now"}</button>`
            }
          </div>
        </div>
      </div>
    </div>
  `;
}

export function renderPrimeProModals(state: ManagerSnapshot, pinEnabled: boolean): string {
  if (!activeModal) return "";
  if (activeModal === "guide") return renderGuideModal();
  if (activeModal === "security") return renderSecurityModal(state, pinEnabled);
  if (activeModal === "bug") return renderBugModal(state);
  if (activeModal === "byok") return renderByokModal();
  if (activeModal === "vault") return renderVaultModal();
  if (activeModal === "backup") return renderBackupModal(state);
  return "";
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function bindPrimeProEvents(state: ManagerSnapshot, cb: PrimeProCallbacks): void {
  if (!activeModal) return;

  // Backdrop click to close
  const backdrop = document.querySelector<HTMLElement>("[data-pp-backdrop='1']");
  backdrop?.addEventListener("click", (ev) => {
    if (ev.target === backdrop) {
      closePrimeProModal();
      cb.syncOverlay();
      cb.rerender();
    }
  });

  document.querySelectorAll<HTMLElement>("[data-pp-close='1']").forEach((btn) => {
    btn.addEventListener("click", () => {
      closePrimeProModal();
      cb.syncOverlay();
      cb.rerender();
    });
  });

  document.querySelectorAll<HTMLElement>("[data-pp-open-modal]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.ppOpenModal as Exclude<PrimeProModalKind, null> | undefined;
      if (next) {
        openPrimeProModal(next);
        cb.syncOverlay();
        cb.rerender();
      }
    });
  });

  document.querySelectorAll<HTMLElement>("[data-pp-ext]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const url = btn.dataset.ppExt;
      if (url) cb.openExternalUrl(url);
    });
  });

  // Guide step switching (0..3)
  document.querySelectorAll<HTMLElement>("[data-pp-guide-step]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.ppGuideStep ?? "0");
      guideStep = Number.isFinite(idx) ? Math.max(0, Math.min(3, idx)) : 0;
      cb.rerender();
    });
  });

  document.querySelectorAll<HTMLElement>("[data-pp-toggle-lang='1']").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next: "en" | "bn" = getLanguage() === "bn" ? "en" : "bn";
      setLanguage(next);
      cb.onLanguageChange?.(next);
      cb.rerender();
    });
  });

  document.querySelectorAll<HTMLElement>("[data-pp-open-faq='1']").forEach((btn) => {
    btn.addEventListener("click", () => {
      openPrimeProModal("guide", 1);
      cb.syncOverlay();
      cb.rerender();
    });
  });

  const finishGuide = document.querySelector<HTMLElement>("[data-pp-finish-guide='1']");
  finishGuide?.addEventListener("click", () => {
    closePrimeProModal();
    cb.syncOverlay();
    cb.rerender();
  });

  // Security -> PIN Lock
  const lockAction = document.querySelector<HTMLElement>("[data-pp-action-lock='1']");
  lockAction?.addEventListener("click", () => {
    closePrimeProModal();
    cb.openPrivacyLock();
    cb.syncOverlay();
    cb.rerender();
  });

  // Bug Report & Live Fix Status bindings
  if (activeModal === "bug" && bugViewTab === "status" && !liveStatusData && !liveStatusLoading && !liveStatusError) {
    void loadLiveFixStatus(cb.rerender);
  }

  document.querySelectorAll<HTMLElement>("[data-pp-bug-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.ppBugView;
      if (next === "send" || next === "status") {
        bugViewTab = next;
        cb.rerender();
        if (next === "status" && !liveStatusData && !liveStatusLoading) {
          void loadLiveFixStatus(cb.rerender);
        }
      }
    });
  });

  document.querySelector<HTMLElement>("[data-pp-status-refresh='1']")?.addEventListener("click", () => {
    void loadLiveFixStatus(cb.rerender);
  });

  document.querySelectorAll<HTMLElement>("[data-pp-bug-kind]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const k = btn.dataset.ppBugKind;
      if (k === "bug" || k === "feature") {
        bugKind = k;
        cb.rerender();
      }
    });
  });

  const titleInput = document.querySelector<HTMLInputElement>("#pp-bug-title");
  titleInput?.addEventListener("input", () => {
    bugTitle = titleInput.value;
  });

  const detailsInput = document.querySelector<HTMLTextAreaElement>("#pp-bug-details");
  detailsInput?.addEventListener("input", () => {
    bugDetails = detailsInput.value;
  });

  const contactInput = document.querySelector<HTMLInputElement>("#pp-bug-contact");
  contactInput?.addEventListener("input", () => {
    bugContact = contactInput.value;
  });

  const shotInput = document.querySelector<HTMLInputElement>("#pp-bug-screenshot");
  document.querySelector<HTMLButtonElement>("#pp-bug-pick-img")?.addEventListener("click", () => {
    shotInput?.click();
  });
  document.querySelector<HTMLButtonElement>("#pp-bug-remove-img")?.addEventListener("click", () => {
    bugScreenshotBase64 = "";
    bugScreenshotPreview = "";
    bugScreenshotName = "";
    cb.rerender();
  });
  shotInput?.addEventListener("change", () => {
    const file = shotInput.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 1280;
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        if (w > maxDim || h > maxDim) {
          const ratio = Math.min(maxDim / w, maxDim / h);
          w = Math.max(1, Math.round(w * ratio));
          h = Math.max(1, Math.round(h * ratio));
        }
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          cb.showToast(tr("Could not process image.", "ছবি প্রসেস করা যায়নি।"));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.78);
        const rawB64 = dataUrl.includes(",") ? dataUrl.split(",")[1] : dataUrl;
        if (rawB64.length > 1_450_000) {
          cb.showToast(tr("Screenshot is too large even after compression.", "কম্প্রেস করার পরও স্ক্রিনশটটি অনেক বড়।"));
          return;
        }
        bugScreenshotPreview = dataUrl;
        bugScreenshotBase64 = rawB64;
        const baseName = file.name.replace(/\.[^.]+$/, "") || "screenshot";
        bugScreenshotName = `${baseName}.jpg`;
        cb.rerender();
      };
      img.onerror = () => {
        cb.showToast(tr("Unsupported image file.", "এই ছবি ফরম্যাট সাপোর্ট করে না।"));
      };
      if (typeof reader.result === "string") {
        img.src = reader.result;
      }
    };
    reader.readAsDataURL(file);
  });

  document.querySelector<HTMLElement>("[data-pp-bug-copy='1']")?.addEventListener("click", async () => {
    const contactLine = bugContact.trim() ? `\nContact: ${bugContact.trim()}` : "";
    const summary = `[${bugKind === "bug" ? "Bug Report" : "Feature Request"}] ${bugTitle.trim() || "MusePrime Feedback"}${contactLine}\n${bugDetails.trim() || "(No details provided)"}\n\n---\n${formatAppDiagnostics(state)}`;
    const ok = await copyText(summary);
    cb.showToast(ok ? "Report copied! Paste it in Messenger or Telegram." : "Copy failed");
  });

  document.querySelector<HTMLElement>("[data-pp-bug-submit='1']")?.addEventListener("click", () => {
    cb.openExternalUrl(buildGithubIssueUrl(state));
    cb.showToast("Opening pre-filled GitHub Issue...");
  });

  document.querySelector<HTMLElement>("[data-pp-bug-direct='1']")?.addEventListener("click", async () => {
    if (bugSending) return;
    if (!bugTitle.trim() && !bugDetails.trim()) {
      bugFeedbackMsg = tr("Please write a short summary or details first.", "অনুগ্রহ করে সংক্ষিপ্ত শিরোনাম বা বিবরণ লিখুন।");
      bugFeedbackIsError = true;
      cb.rerender();
      return;
    }
    bugSending = true;
    bugFeedbackMsg = "";
    bugFeedbackIsError = false;
    cb.rerender();
    try {
      const res = await invoke<CommunityReportResponse>("submit_community_report", {
        req: {
          kind: bugKind,
          title: bugTitle.trim() || "MusePrime User Report",
          details: bugDetails.trim() || "(No details provided)",
          contact: bugContact.trim() || null,
          diagnostics: formatAppDiagnostics(state),
          appVersion: APP_VERSION,
          platform: state.platform || navigator.platform || "unknown",
          screenshotBase64: bugScreenshotBase64 || null,
          screenshotName: bugScreenshotBase64 ? bugScreenshotName || "screenshot.jpg" : null,
        },
      });
      if (res.delivered) {
        bugTitle = "";
        bugDetails = "";
        bugScreenshotBase64 = "";
        bugScreenshotPreview = "";
        bugScreenshotName = "";
        bugFeedbackMsg = "✅ " + res.message;
        bugFeedbackIsError = false;
        cb.showToast(tr("Report sent directly to the MusePrime team!", "রিপোর্ট সরাসরি MusePrime টিমের কাছে পাঠানো হয়েছে!"));
      } else {
        const contactLine = bugContact.trim() ? `\nContact: ${bugContact.trim()}` : "";
        const summary = `[${bugKind === "bug" ? "Bug Report" : "Feature Request"}] ${bugTitle.trim()}${contactLine}\n${bugDetails.trim()}\n\n---\n${formatAppDiagnostics(state)}`;
        await copyText(summary);
        bugFeedbackMsg = "📋 Direct relay not active yet — we copied your report to clipboard! Paste it directly in Messenger or tap GitHub ↗.";
        bugFeedbackIsError = false;
        cb.showToast("Report copied to clipboard for Messenger!");
      }
    } catch (err) {
      bugFeedbackMsg = typeof err === "string" ? err : err instanceof Error ? err.message : String(err);
      bugFeedbackIsError = true;
    } finally {
      bugSending = false;
      cb.rerender();
    }
  });

  // BYOK API Studio bindings
  if (activeModal === "byok") {
    const msgsEl = document.querySelector<HTMLElement>("#pp-byok-messages");
    if (msgsEl) msgsEl.scrollTop = msgsEl.scrollHeight;

    document.querySelectorAll<HTMLElement>("[data-pp-byok-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const pid = btn.dataset.ppByokPreset;
        if (!pid) return;
        byokConfig.presetId = pid;
        byokError = "";
        if (!byokConfig.keys[pid]?.trim() && pid !== "custom") {
          byokConfigOpen = true;
        }
        saveByokState();
        cb.rerender();
      });
    });

    document.querySelector<HTMLElement>("[data-pp-byok-toggle-cfg='1']")?.addEventListener("click", () => {
      byokConfigOpen = !byokConfigOpen;
      cb.rerender();
    });

    document.querySelector<HTMLElement>("[data-pp-byok-save-cfg='1']")?.addEventListener("click", () => {
      const preset = getPreset(byokConfig.presetId);
      const keyVal = document.querySelector<HTMLInputElement>("#pp-byok-key")?.value ?? "";
      const modelVal = document.querySelector<HTMLInputElement>("#pp-byok-model")?.value ?? "";
      const baseVal = document.querySelector<HTMLInputElement>("#pp-byok-base")?.value ?? "";
      const sysVal = document.querySelector<HTMLInputElement>("#pp-byok-sys")?.value ?? "";
      byokConfig.keys[preset.id] = keyVal.trim();
      byokConfig.models[preset.id] = modelVal.trim() || preset.defaultModel;
      byokConfig.baseUrls[preset.id] = baseVal.trim() || preset.baseUrl;
      byokConfig.systemPrompt = sysVal.trim();
      byokConfigOpen = false;
      byokError = "";
      saveByokState();
      cb.showToast(`${preset.name} API settings saved locally`);
      cb.rerender();
    });

    document.querySelector<HTMLElement>("[data-pp-byok-new='1']")?.addEventListener("click", () => {
      createByokThread();
      byokError = "";
      cb.rerender();
    });

    document.querySelectorAll<HTMLElement>("[data-pp-byok-thread]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tid = btn.dataset.ppByokThread;
        if (!tid) return;
        byokActiveThreadId = tid;
        const th = getActiveByokThread();
        if (th) {
          byokConfig.presetId = th.presetId;
          byokConfig.models[th.presetId] = th.model;
        }
        byokError = "";
        cb.rerender();
      });
    });

    document.querySelectorAll<HTMLElement>("[data-pp-byok-del-thread]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const tid = btn.dataset.ppByokDelThread;
        if (!tid) return;
        byokThreads = byokThreads.filter((t) => t.id !== tid);
        if (byokActiveThreadId === tid) {
          byokActiveThreadId = byokThreads[0]?.id ?? null;
        }
        saveByokState();
        cb.rerender();
      });
    });

    document.querySelectorAll<HTMLElement>("[data-pp-byok-qp]").forEach((btn) => {
      btn.addEventListener("click", () => {
        byokDraft = (btn.dataset.ppByokQp ?? "") + " ";
        cb.rerender();
        const inp = document.querySelector<HTMLTextAreaElement>("#pp-byok-input");
        inp?.focus();
      });
    });

    document.querySelectorAll<HTMLElement>("[data-pp-byok-copy]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const idx = Number(btn.dataset.ppByokCopy ?? "-1");
        const msg = getActiveByokThread()?.messages[idx];
        if (!msg) return;
        const ok = await copyText(msg.content);
        cb.showToast(ok ? "Reply copied!" : "Copy failed");
      });
    });

    document.querySelector<HTMLElement>("[data-pp-byok-save-note='1']")?.addEventListener("click", async () => {
      const th = getActiveByokThread();
      if (!th || th.messages.length === 0) return;
      const md = th.messages
        .map((m) => `### ${m.role === "user" ? "You" : m.model || th.model}\n${m.content}`)
        .join("\n\n---\n\n");
      await cb.saveToNotebook(`API Chat: ${th.title}`, md);
      cb.showToast("Saved conversation to Global Notebook!");
    });

    const inputEl = document.querySelector<HTMLTextAreaElement>("#pp-byok-input");
    inputEl?.addEventListener("input", () => {
      byokDraft = inputEl.value;
    });

    const sendNow = async () => {
      if (byokSending) return;
      const text = byokDraft.trim();
      if (!text) return;

      // Capture unsaved config inputs if panel is open
      const preset = getPreset(byokConfig.presetId);
      if (byokConfigOpen) {
        const keyEl = document.querySelector<HTMLInputElement>("#pp-byok-key");
        const modelEl = document.querySelector<HTMLInputElement>("#pp-byok-model");
        const baseEl = document.querySelector<HTMLInputElement>("#pp-byok-base");
        const sysEl = document.querySelector<HTMLInputElement>("#pp-byok-sys");
        if (keyEl) byokConfig.keys[preset.id] = keyEl.value.trim();
        if (modelEl && modelEl.value.trim()) byokConfig.models[preset.id] = modelEl.value.trim();
        if (baseEl && baseEl.value.trim()) byokConfig.baseUrls[preset.id] = baseEl.value.trim();
        if (sysEl) byokConfig.systemPrompt = sysEl.value.trim();
      }

      const apiKey = (byokConfig.keys[preset.id] || "").trim();
      const baseUrl = (byokConfig.baseUrls[preset.id] || preset.baseUrl).trim();
      const model = (byokConfig.models[preset.id] || preset.defaultModel).trim();
      if (!apiKey && preset.id !== "custom") {
        byokConfigOpen = true;
        byokError = `Enter your ${preset.name} API key first (${preset.hint}).`;
        cb.rerender();
        return;
      }

      let thread = getActiveByokThread();
      if (!thread) thread = createByokThread();
      if (thread.messages.length === 0) {
        thread.title = text.slice(0, 36) + (text.length > 36 ? "…" : "");
      }
      thread.presetId = preset.id;
      thread.model = model;
      thread.updatedAt = Date.now();
      thread.messages.push({ role: "user", content: text, ts: Date.now() });

      byokDraft = "";
      byokError = "";
      byokSending = true;
      byokConfigOpen = false;
      saveByokState();
      cb.rerender();

      try {
        const resp = await invoke<ByokRustResponse>("byok_chat_completion", {
          req: {
            protocol: preset.protocol,
            baseUrl,
            apiKey,
            model,
            systemPrompt: byokConfig.systemPrompt || null,
            messages: thread.messages.slice(-24).map((m) => ({
              role: m.role,
              content: m.content,
            })),
            temperature: 0.7,
          },
        });
        thread.messages.push({
          role: "assistant",
          content: resp.content,
          ts: Date.now(),
          model: resp.model || model,
          usageText: resp.usageText || undefined,
        });
        thread.updatedAt = Date.now();
        saveByokState();
      } catch (err) {
        byokError = typeof err === "string" ? err : err instanceof Error ? err.message : String(err);
      } finally {
        byokSending = false;
        cb.rerender();
      }
    };

    inputEl?.addEventListener("keydown", (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") {
        ev.preventDefault();
        void sendNow();
      }
    });

    document.querySelector<HTMLElement>("[data-pp-byok-send='1']")?.addEventListener("click", () => {
      void sendNow();
    });
  }

  // Live Prompt & Skill Vault bindings
  if (activeModal === "vault") {
    if (!vaultData && !vaultLoading && !vaultError) {
      void loadLivePromptVault(cb.rerender);
    }

    document.querySelectorAll<HTMLElement>("[data-pp-vault-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = btn.dataset.ppVaultCat || "all";
        vaultCategory = next;
        cb.rerender();
      });
    });

    const searchEl = document.querySelector<HTMLInputElement>("#pp-vault-search");
    searchEl?.addEventListener("input", () => {
      vaultQuery = searchEl.value;
      cb.rerender();
      const restored = document.querySelector<HTMLInputElement>("#pp-vault-search");
      if (restored) {
        restored.focus();
        restored.setSelectionRange(restored.value.length, restored.value.length);
      }
    });

    document.querySelector<HTMLElement>("[data-pp-vault-refresh='1']")?.addEventListener("click", () => {
      void loadLivePromptVault(cb.rerender, true);
    });

    document.querySelectorAll<HTMLElement>("[data-pp-vault-copy]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.ppVaultCopy;
        const item = vaultData?.items.find((i) => i.id === id);
        if (!item) return;
        const ok = await copyText(item.prompt);
        cb.showToast(ok ? `Copied "${item.title}" — paste into any AI!` : "Copy failed");
      });
    });

    document.querySelectorAll<HTMLElement>("[data-pp-vault-broadcast]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.ppVaultBroadcast;
        const item = vaultData?.items.find((i) => i.id === id);
        if (!item) return;
        closePrimeProModal();
        cb.syncOverlay();
        cb.usePromptInBroadcast?.(item.prompt);
        cb.showToast(`Loaded "${item.title}" into Broadcast!`);
      });
    });

    document.querySelectorAll<HTMLElement>("[data-pp-vault-save]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.ppVaultSave;
        const item = vaultData?.items.find((i) => i.id === id);
        if (!item) return;
        if (cb.savePromptTemplate) {
          const shortcut = item.id.replace(/[^a-z0-9-]/gi, "").slice(0, 18) || "skill";
          await cb.savePromptTemplate(item.title, shortcut, item.prompt);
          cb.showToast(`Saved "${item.title}" to your offline Prompts!`);
        } else {
          await copyText(item.prompt);
          cb.showToast("Prompt copied!");
        }
      });
    });
  }

  // 1-Tap Encrypted Workspace Backup & Restore bindings
  if (activeModal === "backup") {
    document.querySelectorAll<HTMLElement>("[data-pp-backup-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = btn.dataset.ppBackupTab;
        if (next === "export" || next === "import") {
          backupTab = next;
          backupMsg = "";
          backupIsError = false;
          cb.rerender();
        }
      });
    });

    const passInput = document.querySelector<HTMLInputElement>("#pp-backup-pass");
    passInput?.addEventListener("input", () => {
      backupPass = passInput.value;
    });

    const importArea = document.querySelector<HTMLTextAreaElement>("#pp-backup-text");
    importArea?.addEventListener("input", () => {
      backupImportText = importArea.value;
    });

    const fileInput = document.querySelector<HTMLInputElement>("#pp-backup-file");
    fileInput?.addEventListener("change", async () => {
      const f = fileInput.files?.[0];
      if (!f) return;
      try {
        backupImportText = await f.text();
        backupMsg = `Loaded backup file "${f.name}" — enter passphrase and tap Restore Now.`;
        backupIsError = false;
        cb.rerender();
      } catch (err) {
        backupMsg = `Could not read file: ${err instanceof Error ? err.message : String(err)}`;
        backupIsError = true;
        cb.rerender();
      }
    });

    document.querySelector<HTMLElement>("[data-pp-backup-copy-bundle='1']")?.addEventListener("click", async () => {
      if (!lastExportedBundle) return;
      const ok = await copyText(lastExportedBundle);
      cb.showToast(ok ? "Encrypted backup copied! Save it safely." : "Copy failed");
    });

    document.querySelector<HTMLElement>("[data-pp-backup-export='1']")?.addEventListener("click", async () => {
      if (backupBusy) return;
      const pass = backupPass.trim();
      if (pass.length < 4) {
        backupMsg = "Please enter a passphrase of at least 4 characters.";
        backupIsError = true;
        cb.rerender();
        return;
      }
      backupBusy = true;
      backupMsg = "";
      backupIsError = false;
      cb.rerender();
      try {
        const res = await invoke<{
          filename?: string;
          savedPath?: string | null;
          bundleJson: string;
          accountCount?: number;
        }>("export_sync_bundle", {
          passphrase: pass,
          includeProxy: true,
          accountKeys: null,
          includeFullConfig: true,
        });
        lastExportedBundle = res.bundleJson || "";
        backupMsg = res.savedPath
          ? `✅ Encrypted backup saved (${res.accountCount ?? state.accounts.length} accounts): ${res.savedPath}`
          : `✅ Encrypted backup created (${res.accountCount ?? state.accounts.length} accounts)! Tap Copy below to save it safely.`;
        backupIsError = false;
        cb.showToast("Encrypted backup created!");
      } catch (err) {
        backupMsg = typeof err === "string" ? err : err instanceof Error ? err.message : String(err);
        backupIsError = true;
      } finally {
        backupBusy = false;
        cb.rerender();
      }
    });

    document.querySelector<HTMLElement>("[data-pp-backup-import='1']")?.addEventListener("click", async () => {
      if (backupBusy) return;
      const pass = backupPass.trim();
      const raw = backupImportText.trim();
      if (pass.length < 4) {
        backupMsg = "Please enter the passphrase used when creating this backup.";
        backupIsError = true;
        cb.rerender();
        return;
      }
      if (!raw) {
        backupMsg = "Please choose a backup file or paste the encrypted backup text.";
        backupIsError = true;
        cb.rerender();
        return;
      }
      backupBusy = true;
      backupMsg = "";
      backupIsError = false;
      cb.rerender();
      try {
        await invoke("import_sync_bundle", {
          bundleJson: raw,
          passphrase: pass,
          includeProxy: true,
          includeFullConfig: true,
        });
        backupImportText = "";
        backupMsg = "✅ Workspace restored successfully! All accounts & sessions are ready.";
        backupIsError = false;
        await cb.refreshState?.();
        cb.showToast("Workspace restored successfully!");
      } catch (err) {
        backupMsg = typeof err === "string" ? err : err instanceof Error ? err.message : String(err);
        backupIsError = true;
      } finally {
        backupBusy = false;
        cb.rerender();
      }
    });
  }
}
