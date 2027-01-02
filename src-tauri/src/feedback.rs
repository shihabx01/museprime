use serde::{Deserialize, Serialize};

const DEFAULT_STATUS_URL: &str =
  "https://raw.githubusercontent.com/shihabx01/museprime/main/docs/status.json";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommunityReportRequest {
  pub kind: String, // "bug" | "feature"
  pub title: String,
  pub details: String,
  pub contact: Option<String>,
  pub diagnostics: String,
  pub app_version: String,
  pub platform: String,
  #[serde(default)]
  pub screenshot_base64: Option<String>,
  #[serde(default)]
  pub screenshot_name: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommunityReportResponse {
  pub delivered: bool,
  pub configured: bool,
  pub message: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveFixItem {
  pub id: String,
  pub title: String,
  pub status: String, // "fixed" | "in_progress" | "planned"
  pub version: Option<String>,
  pub note: Option<String>,
  pub date: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveFixStatusResponse {
  pub updated_at: String,
  pub latest_version: String,
  pub webhook_enabled: bool,
  pub items: Vec<LiveFixItem>,
}

fn baked_report_webhook_url() -> Option<&'static str> {
  option_env!("MUSEPRIME_REPORT_WEBHOOK_URL")
    .map(str::trim)
    .filter(|u| u.starts_with("https://"))
}

pub async fn run_submit_community_report(
  req: CommunityReportRequest,
) -> Result<CommunityReportResponse, String> {
  let title = req.title.trim();
  let details = req.details.trim();
  if title.is_empty() && details.is_empty() {
    return Err("Please describe your issue or idea before sending.".to_string());
  }

  let screenshot_b64 = req
    .screenshot_base64
    .as_deref()
    .map(str::trim)
    .filter(|s| !s.is_empty());
  if let Some(b64) = screenshot_b64 {
    // Cap base64 string at ~1.5 MB (~1.1 MB binary image)
    if b64.len() > 1_500_000 {
      return Err("Screenshot is too large (max ~1 MB). Please choose a smaller image.".to_string());
    }
  }
  let screenshot_name = req
    .screenshot_name
    .as_deref()
    .map(str::trim)
    .filter(|s| !s.is_empty())
    .unwrap_or("screenshot.jpg");

  let Some(webhook_url) = baked_report_webhook_url() else {
    return Ok(CommunityReportResponse {
      delivered: false,
      configured: false,
      message: "Direct relay webhook is not enabled in this build yet — use Copy for Messenger or GitHub Issue below.".to_string(),
    });
  };

  let client = crate::platform::new_reqwest_client_builder()
    .user_agent("MusePrime-Reporter/1.0")
    .connect_timeout(std::time::Duration::from_secs(12))
    .timeout(std::time::Duration::from_secs(30))
    .build()
    .map_err(|e| format!("Failed to initialize HTTP client: {e}"))?;

  let app_ver = if req.app_version.trim().is_empty() {
    env!("CARGO_PKG_VERSION")
  } else {
    req.app_version.trim()
  };
  let contact_clean = req.contact.as_deref().map(str::trim).unwrap_or("");
  let kind_label = if req.kind.trim() == "feature" {
    "✨ Feature Idea"
  } else {
    "🐞 Bug Report"
  };
  let formatted_text = format!(
    "{kind_label}\n━━━━━━━━━━━━━━\n📌 {title}\n\n📝 {details}\n\n👤 Contact: {}\n📱 Platform: {} · v{app_ver}\n━━━━━━━━━━━━━━\n{}",
    if contact_clean.is_empty() { "Anonymous" } else { contact_clean },
    req.platform.trim(),
    req.diagnostics.trim()
  );

  let mut payload = serde_json::json!({
    "kind": req.kind.trim(),
    "title": title,
    "details": details,
    "contact": contact_clean,
    "diagnostics": req.diagnostics.trim(),
    "appVersion": app_ver,
    "platform": req.platform.trim(),
    "text": formatted_text,
    "message": formatted_text,
    "source": "museprime-in-app"
  });
  if let Some(b64) = screenshot_b64 {
    if let Some(obj) = payload.as_object_mut() {
      obj.insert("screenshotBase64".to_string(), serde_json::Value::String(b64.to_string()));
      obj.insert("screenshotName".to_string(), serde_json::Value::String(screenshot_name.to_string()));
    }
  }

  let resp = client
    .post(webhook_url)
    .header("Content-Type", "application/json")
    .json(&payload)
    .send()
    .await
    .map_err(|e| format!("Could not reach report server: {e}"))?;

  let status = resp.status();
  let body = resp.text().await.unwrap_or_default();
  if !status.is_success() {
    let snippet: String = body.chars().take(160).collect();
    return Err(format!("Report server returned HTTP {}: {}", status.as_u16(), snippet));
  }

  // Detect Apps Script JSON error payloads (e.g. {"ok": false, "error": "..."}) even when HTTP is 200
  if let Ok(val) = serde_json::from_str::<serde_json::Value>(&body) {
    if val.get("ok").and_then(|v| v.as_bool()) == Some(false) {
      let err_msg = val
        .get("error")
        .and_then(|v| v.as_str())
        .unwrap_or("Relay returned ok=false");
      return Err(format!("Report relay failed: {err_msg}"));
    }
  }

  Ok(CommunityReportResponse {
    delivered: true,
    configured: true,
    message: "Report sent directly to the developer! Track fixes in the Live Status tab.".to_string(),
  })
}

pub async fn run_fetch_live_fix_status() -> Result<LiveFixStatusResponse, String> {
  let client = crate::platform::new_reqwest_client_builder()
    .user_agent("MusePrime-Status/1.0")
    .connect_timeout(std::time::Duration::from_secs(10))
    .timeout(std::time::Duration::from_secs(15))
    .build()
    .map_err(|e| format!("Failed to initialize HTTP client: {e}"))?;

  let resp = client
    .get(DEFAULT_STATUS_URL)
    .header("Cache-Control", "no-cache")
    .send()
    .await
    .map_err(|e| format!("Could not load live fix status: {e}"))?;

  if !resp.status().is_success() {
    return Err(format!("Status feed HTTP {}", resp.status().as_u16()));
  }

  let body = resp
    .text()
    .await
    .map_err(|e| format!("Failed reading status feed: {e}"))?;

  #[derive(Deserialize)]
  #[serde(rename_all = "camelCase")]
  struct RawFeed {
    updated_at: String,
    latest_version: String,
    items: Vec<LiveFixItem>,
  }

  let parsed: RawFeed =
    serde_json::from_str(&body).map_err(|e| format!("Invalid status feed JSON: {e}"))?;

  Ok(LiveFixStatusResponse {
    updated_at: parsed.updated_at,
    latest_version: parsed.latest_version,
    webhook_enabled: baked_report_webhook_url().is_some(),
    items: parsed.items,
  })
}

const PROMPT_VAULT_URLS: &[&str] = &[
  "https://shihabx01.github.io/museprime/prompts.json",
  "https://raw.githubusercontent.com/shihabx01/museprime/main/docs/prompts.json",
];

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LivePromptVaultItem {
  pub id: String,
  pub title: String,
  pub category: String,
  pub badge: Option<String>,
  pub description: String,
  pub prompt: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LivePromptVaultResponse {
  pub updated_at: String,
  pub announcement: Option<String>,
  pub items: Vec<LivePromptVaultItem>,
}

pub async fn run_fetch_live_prompt_vault() -> Result<LivePromptVaultResponse, String> {
  let client = crate::platform::new_reqwest_client_builder()
    .user_agent("MusePrime-PromptVault/1.0")
    .connect_timeout(std::time::Duration::from_secs(10))
    .timeout(std::time::Duration::from_secs(15))
    .build()
    .map_err(|e| format!("Failed to initialize HTTP client: {e}"))?;

  let mut last_err = String::from("Could not reach live Prompt Vault");
  for url in PROMPT_VAULT_URLS {
    match client
      .get(*url)
      .header("Cache-Control", "no-cache")
      .send()
      .await
    {
      Ok(resp) if resp.status().is_success() => {
        if let Ok(body) = resp.text().await {
          if let Ok(parsed) = serde_json::from_str::<LivePromptVaultResponse>(&body) {
            return Ok(parsed);
          }
          last_err = "Invalid Prompt Vault JSON".to_string();
        }
      }
      Ok(resp) => {
        last_err = format!("Prompt Vault HTTP {}", resp.status().as_u16());
      }
      Err(e) => {
        last_err = format!("Could not load Prompt Vault: {e}");
      }
    }
  }
  Err(last_err)
}
