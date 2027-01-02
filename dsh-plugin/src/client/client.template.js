window.__ModuleLoader__.load({
  id: 'dsh-scidata-plugin',
  factory(require) {
    'use strict';

    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useMemo, useRef, useState } = React;
    /* __SCIDATA_WALLPAPER_LAYER__ */

const NS = 'scidataFeedback';
    const PANEL_ID = 'dsh-scidata-feedback-panel';
    const TITLE_ID = 'dsh-sf-dialog-title';
    const SUBTITLE_ID = 'dsh-sf-dialog-subtitle';
    const VALIDATION_ID = 'dsh-sf-validation-error';
    const CATEGORIES = ['bug', 'idea', 'question', 'other'];
    const CHANNELS = ['local', 'webhook', 'github'];
    const UI_SCHEMA = 'scidata-feedback/v1';
    const GITHUB_URL_MAX = 8000;
    const GITHUB_OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
    const GITHUB_REPO = /^[A-Za-z0-9._-]{1,100}$/;
    const STAR_URL = 'https://github.com/wwweeerrr123/scidata-pipeline';

    // END GENERATED DASHBOARD DATA

    const zh = {
      button: '反馈意见 / Feedback',
      buttonAria: '打开 SciData 反馈表单（提交后跳转 GitHub 提交 Issue）',
      starButton: '点个 Star / Star on GitHub',
      starButtonAria: '在 GitHub 打开 SciData-Pipeline 仓库（新标签页）',
      dialogTitle: '发送反馈',
      subtitle: '帮助我们改进 SciData DSH 插件；提交后会打开预填好的 GitHub Issue 页面',
      close: '关闭反馈表单',
      closeWhileSubmitting: '收起表单（提交将在后台继续）',
      categoryLabel: '类别',
      'category.bug': '问题 / Bug',
      'category.idea': '建议 / Idea',
      'category.question': '疑问 / Question',
      'category.other': '其他 / Other',
      fieldTitle: '标题',
      titlePlaceholder: '用一句话概括你的反馈',
      fieldDetails: '详细描述',
      detailsPlaceholder: '请描述发生了什么、如何复现，或你希望改进什么。',
      fieldContact: '联系方式',
      optional: '选填',
      contactPlaceholder: '邮箱、GitHub 用户名或其他联系方式',
      channelLabel: '提交去向',
      'channel.local': '仅本机收件箱',
      'channel.webhook': 'Webhook 服务',
      'channel.github': 'GitHub 预填 Issue（提交后跳转 github.com）',
      'channel.unknown': 'GitHub 预填 Issue（默认；提交后跳转 github.com）',
      'privacy.local': '反馈只会保存到这台电脑的反馈收件箱，不会自动发送给维护者；请勿填写密钥、令牌或敏感数据。',
      'privacy.webhook': '反馈将发送到部署者配置的 Webhook 服务；请勿填写密钥、令牌或敏感数据。',
      'privacy.github': '点击“提交并跳转 GitHub”后会生成预填好的 GitHub Issue（含类别、标题、详情与插件版本），并在新标签页打开 github.com；反馈不会自动发布，仍需你在 GitHub 页面检查并点击 “Submit new issue” 完成提交，无需任何登录令牌。请勿填写密钥、令牌或敏感数据。',
      'privacy.unknown': '默认走 GitHub：提交后会生成预填好的 GitHub Issue（含类别、标题、详情与插件版本）并在新标签页打开 github.com，由你检查并点击 “Submit new issue” 完成提交；部署者也可能改为本机收件箱或 Webhook。请勿填写密钥、令牌或敏感数据。',
      submit: '提交并跳转 GitHub',
      submitting: '正在生成 GitHub Issue…',
      cancel: '取消',
      sendAnother: '再写一条',
      localSavedTitle: '已保存到本机，尚未发送给维护者',
      localSavedBody: '反馈已写入本机反馈收件箱。维护者不会自动收到；如需送达，请联系部署者配置 Webhook 或 GitHub 渠道。',
      webhookTitle: '已发送到 Webhook',
      webhookBody: '反馈已交给配置的 Webhook 服务处理（HTTP {status}）。',
      githubReadyTitle: '已生成 GitHub Issue，请在 GitHub 页面提交',
      githubReadyHint: '反馈尚未发送到 GitHub。请打开下方预填的 Issue 链接，检查内容并点击 “Submit new issue” 完成提交。',
      githubOpenedHint: '已在新标签页打开预填好的 GitHub Issue。反馈还没发出去：请在 GitHub 页面检查内容并点击 “Submit new issue” 完成提交；如果没看到新标签页，请点下方“在 GitHub 打开 Issue”按钮。',
      githubBlockedHint: '浏览器阻止了自动打开新标签页。请点击下方“在 GitHub 打开 Issue”按钮，检查预填内容并点击 “Submit new issue” 完成提交。',
      githubOpen: '在 GitHub 打开 Issue',
      successTitle: '反馈已受理',
      successFallback: '反馈已提交。',
      feedbackId: '反馈编号',
      'validation.title': '标题去除首尾空格后需为 3–120 个字符。',
      'validation.details': '详细描述去除首尾空格后需为 5–8000 个字符。',
      'validation.contact': '联系方式不能超过 200 个字符。',
      'error.generic': '反馈提交失败，请稍后重试。',
      'error.transport': '无法连接 DSH 命令服务：',
      'error.unknownCommand': '反馈命令当前不可用，请确认 dsh-scidata-plugin 已加载并重启 DSH。',
      'error.noResult': 'DSH 命令服务没有返回结果，请稍后重试。',
      'error.noSession': '当前没有可用的会话，无法提交反馈。请先新建或打开一个会话后重试。',
      'error.githubLink': '无法生成有效的 GitHub 预填链接，请检查仓库配置或缩短反馈内容。',
      'error.code.INVALID_FEEDBACK': '反馈内容未通过校验，请检查标题、详细描述和联系方式后重试。',
      'error.code.INVALID_FEEDBACK_PAYLOAD': '反馈数据无效或过大，请刷新页面后重试。',
      'error.code.INVALID_FEEDBACK_CONFIG': '反馈渠道配置无效，请联系部署者检查 feedback 配置。',
      'error.code.INVALID_CONFIG': '插件配置无效，请联系部署者检查 plugin config。',
      'error.code.FEEDBACK_STORAGE_FAILED': '无法写入本机反馈收件箱，请检查目录权限或 feedback.directory 配置。',
      'error.code.FEEDBACK_WEBHOOK_FAILED': 'Webhook 发送失败，请稍后重试或联系部署者检查 Webhook。',
      'error.code.FEEDBACK_TIMEOUT': 'Webhook 请求超时，请稍后重试。',
      'error.code.FEEDBACK_AUTH_MISSING': 'Webhook 认证令牌未配置，请联系部署者检查 feedback.tokenEnv 对应环境变量。',
      'error.code.FEEDBACK_AUTH_INVALID': 'Webhook 认证令牌格式无效，请联系部署者仅使用可见 ASCII 字符并重新设置令牌。',
      'error.code.FEEDBACK_URL_TOO_LONG': '反馈内容过长，无法生成 GitHub 预填 Issue。请缩短内容，或改用 local / webhook 渠道。',
      'error.code.FEEDBACK_FAILED': '反馈提交失败，请稍后重试。',
      dashboardEntry: '数据面板',
      dashboardEntryAria: '打开 SciData 数据面板（视频页 + 系统级独立悬浮窗，只读实时审计）',
      dashboardVideoLabel: 'SciData 数据面板 · 沉浸式视频页（只读实时审计）',
      dashboardVideoFallbackLabel: 'SciData 数据面板 · 只读实时审计',
      dashboardVideoStatusReady: '视频已就绪',
      dashboardVideoStatusFallback: '视频不可用 · 优雅降级背景',
      dashboardVideoStatusChecking: '正在检查视频缓存…',
      dashboardVideoStatusDownloading: '正在缓存视频 {percent}%',
      dashboardVideoStatusVerifying: '正在校验视频完整性…',
      dashboardVideoStatusOffline: '网络不可用 · 可重试',
      dashboardVideoStatusError: '视频资源加载失败 · 可重试',
      dashboardVideoStatusPaused: '后台缓存已暂停',
      dashboardVideoProvisionChecking: '正在准备壁纸视频…',
      dashboardVideoProvisionCheckingHint: '首次打开会自动下载并缓存到本机，之后可直接离线播放。',
      dashboardVideoProvisionDownloading: '正在缓存壁纸视频 {percent}%',
      dashboardVideoProvisionVerifying: '正在校验视频完整性…',
      dashboardVideoProvisionOffline: '网络不可用 · 视频尚未缓存',
      dashboardVideoProvisionOfflineHint: '无法连接资源服务器。请联网后点击重试；下载完成后会校验完整性并缓存在本机。',
      dashboardVideoProvisionPartialOffline: '部分视频待缓存 · 点击重试',
      dashboardVideoProvisionPartialOfflineHint: '已缓存的视频可继续播放；剩余视频将在网络恢复后继续缓存。',
      dashboardVideoProvisionReconnecting: '正在恢复本地媒体服务…',
      dashboardVideoProvisionReconnectingHint: '已缓存的视频会继续播放。',
      dashboardVideoProvisionServiceOffline: '本地媒体服务暂时不可用 · 点击重试',
      dashboardVideoProvisionServiceOfflineHint: '请稍候重试，本地服务恢复后会自动继续播放。',
      dashboardVideoProvisionError: '视频资源加载失败',
      dashboardVideoProvisionPaused: '后台缓存已暂停',
      dashboardVideoProvisionPausedHint: '已缓存的视频仍可正常播放；可在「媒体与缓存」设置中继续后台缓存。',
      dashboardVideoRetry: '重试下载',
      dashboardVideoRetrying: '正在重试…',
    };

    const en = {
      button: 'Feedback / 反馈意见',
      buttonAria: 'Open the SciData feedback form (submits via a prefilled GitHub issue)',
      starButton: 'Star on GitHub / 点个 Star',
      starButtonAria: 'Open the SciData-Pipeline repository on GitHub (new tab)',
      dialogTitle: 'Send feedback',
      subtitle: 'Help us improve the SciData DSH plugin — submitting opens a prefilled GitHub issue',
      close: 'Close feedback form',
      closeWhileSubmitting: 'Hide form (submission continues in the background)',
      categoryLabel: 'Category',
      'category.bug': 'Bug',
      'category.idea': 'Idea',
      'category.question': 'Question',
      'category.other': 'Other',
      fieldTitle: 'Title',
      titlePlaceholder: 'Summarize your feedback in one line',
      fieldDetails: 'Details',
      detailsPlaceholder: 'Describe what happened, how to reproduce it, or what could improve.',
      fieldContact: 'Contact',
      optional: 'optional',
      contactPlaceholder: 'Email, GitHub handle, or another reply contact',
      channelLabel: 'Delivery',
      'channel.local': 'Local inbox only',
      'channel.webhook': 'Webhook service',
      'channel.github': 'Prefilled GitHub issue (opens github.com after submit)',
      'channel.unknown': 'Prefilled GitHub issue (default; opens github.com after submit)',
      'privacy.local': 'Your feedback is saved only to this computer’s inbox and is not sent to the maintainers automatically. Never include secrets, tokens, or sensitive data.',
      'privacy.webhook': 'Your feedback will be sent to the Webhook service configured by the deployer. Never include secrets, tokens, or sensitive data.',
      'privacy.github': 'Submitting builds a prefilled GitHub issue (category, title, details, and plugin version) and opens github.com in a new tab. Nothing is posted automatically: review it on GitHub and click “Submit new issue” to finish. No token is needed. Never include secrets, tokens, or sensitive data.',
      'privacy.unknown': 'GitHub is the default: submitting builds a prefilled GitHub issue (category, title, details, and plugin version) and opens github.com in a new tab for you to review and submit (the deployer may have configured a local inbox or a Webhook instead). Never include secrets, tokens, or sensitive data.',
      submit: 'Submit & open GitHub',
      submitting: 'Preparing GitHub issue…',
      cancel: 'Cancel',
      sendAnother: 'Send another',
      localSavedTitle: 'Saved locally — not sent to the maintainers yet',
      localSavedBody: 'The feedback was written to the local feedback inbox. Maintainers will not automatically receive it; ask the deployer to configure the Webhook or GitHub channel to deliver it.',
      webhookTitle: 'Sent to the Webhook',
      webhookBody: 'The configured Webhook service processed your feedback (HTTP {status}).',
      githubReadyTitle: 'GitHub issue ready — submit it on GitHub',
      githubReadyHint: 'Your feedback has not been sent to GitHub yet. Open the prefilled issue link below, review it, and click “Submit new issue” to finish.',
      githubOpenedHint: 'The prefilled GitHub issue was opened in a new tab. It is not submitted yet: review it on GitHub and click “Submit new issue” to finish. If no tab appeared, use the “Open issue on GitHub” button below.',
      githubBlockedHint: 'The browser blocked the new tab. Use the “Open issue on GitHub” button below, review the prefilled content, and click “Submit new issue” to finish.',
      githubOpen: 'Open issue on GitHub',
      successTitle: 'Feedback received',
      successFallback: 'Feedback submitted.',
      feedbackId: 'Feedback ID',
      'validation.title': 'Title must be 3–120 characters after trimming.',
      'validation.details': 'Details must be 5–8000 characters after trimming.',
      'validation.contact': 'Contact must be at most 200 characters.',
      'error.generic': 'Feedback submission failed. Please try again.',
      'error.transport': 'Could not reach the DSH command service: ',
      'error.unknownCommand': 'The feedback command is unavailable. Check that dsh-scidata-plugin is loaded and restart DSH.',
      'error.noResult': 'The DSH command service returned no result. Please try again.',
      'error.noSession': 'No conversation is available to submit feedback. Open or start a conversation and try again.',
      'error.githubLink': 'Could not build a valid prefilled GitHub link. Check the repository setting or shorten the feedback.',
      'error.code.INVALID_FEEDBACK': 'The feedback did not pass validation. Check the title, details, and contact, then try again.',
      'error.code.INVALID_FEEDBACK_PAYLOAD': 'The feedback payload is invalid or too large. Refresh the page and try again.',
      'error.code.INVALID_FEEDBACK_CONFIG': 'The feedback channel is misconfigured. Ask the deployer to check the feedback configuration.',
      'error.code.INVALID_CONFIG': 'The plugin configuration is invalid. Ask the deployer to check the plugin config.',
      'error.code.FEEDBACK_STORAGE_FAILED': 'Could not write to the local feedback inbox. Check directory permissions or feedback.directory.',
      'error.code.FEEDBACK_WEBHOOK_FAILED': 'The Webhook delivery failed. Try again later or ask the deployer to check the Webhook.',
      'error.code.FEEDBACK_TIMEOUT': 'The Webhook request timed out. Please try again later.',
      'error.code.FEEDBACK_AUTH_MISSING': 'The Webhook token is not configured. Ask the deployer to check the environment variable named by feedback.tokenEnv.',
      'error.code.FEEDBACK_AUTH_INVALID': 'The Webhook token format is invalid. Ask the deployer to set a token containing only visible ASCII characters.',
      'error.code.FEEDBACK_URL_TOO_LONG': 'The feedback is too long for a prefilled GitHub issue. Shorten it or use the local / webhook channel.',
      'error.code.FEEDBACK_FAILED': 'Feedback submission failed. Please try again.',
      dashboardEntry: 'Dashboard',
      dashboardEntryAria: 'Open the SciData dashboard (video page + system-level floating window, read-only live audit)',
      dashboardVideoLabel: 'SciData Dashboard · immersive video page (read-only live audit)',
      dashboardVideoFallbackLabel: 'SciData Dashboard · read-only live audit',
      dashboardVideoStatusReady: 'Video ready',
      dashboardVideoStatusFallback: 'Video unavailable · graceful fallback',
      dashboardVideoStatusChecking: 'Checking video cache…',
      dashboardVideoStatusDownloading: 'Caching video {percent}%',
      dashboardVideoStatusVerifying: 'Verifying video integrity…',
      dashboardVideoStatusOffline: 'Offline · retry available',
      dashboardVideoStatusError: 'Video resource failed · retry available',
      dashboardVideoStatusPaused: 'Background caching paused',
      dashboardVideoProvisionChecking: 'Preparing wallpaper videos…',
      dashboardVideoProvisionCheckingHint: 'Videos are downloaded and cached on first open, then play locally offline.',
      dashboardVideoProvisionDownloading: 'Caching wallpaper videos {percent}%',
      dashboardVideoProvisionVerifying: 'Verifying video integrity…',
      dashboardVideoProvisionOffline: 'Offline · videos are not cached yet',
      dashboardVideoProvisionOfflineHint: 'Cannot reach the resource server. Reconnect and retry; clips are integrity-checked and cached locally after download.',
      dashboardVideoProvisionPartialOffline: 'Some videos still caching · Retry',
      dashboardVideoProvisionPartialOfflineHint: 'Cached videos keep playing; remaining clips resume when the network returns.',
      dashboardVideoProvisionReconnecting: 'Restoring local media service…',
      dashboardVideoProvisionReconnectingHint: 'Cached videos keep playing while reconnecting.',
      dashboardVideoProvisionServiceOffline: 'Local media service temporarily unavailable · Retry',
      dashboardVideoProvisionServiceOfflineHint: 'Please retry in a moment; playback resumes automatically once the local service is back.',
      dashboardVideoProvisionError: 'Video resource failed to load',
      dashboardVideoProvisionPaused: 'Background caching paused',
      dashboardVideoProvisionPausedHint: 'Cached videos keep playing; resume background caching in Media & cache settings.',
      dashboardVideoRetry: 'Retry download',
      dashboardVideoRetrying: 'Retrying…',
    };

    // Only host theme tokens and non-literal CSS keywords are used here, so
    // the toggle, modal and controls follow DSH's light and dark themes.
    const STYLES = `
    .dsh-sf-root { position: relative; z-index: 1; order: 1; display: inline-flex; align-items: center; column-gap: 8px; max-width: 100%; box-sizing: border-box; font-family: inherit; color: var(--dsw-alias-label-primary); }
    .dsh-sf-root *, .dsh-sf-root *::before, .dsh-sf-root *::after { box-sizing: border-box; }
    .dsh-sf-toggle { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 28px; padding: 4px 10px; border-radius: 8px; border: 1px solid var(--dsw-alias-border-l2); background: transparent; color: var(--dsw-alias-brand-primary); font: inherit; font-size: 12px; font-weight: 600; line-height: 1.3; white-space: nowrap; cursor: pointer; text-decoration: none; transition: border-color .15s ease, background .15s ease, box-shadow .15s ease; }
.dsh-sf-toggle:hover { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-layer-2); }
.dsh-sf-toggle:focus-visible, .dsh-sf-primary:focus-visible, .dsh-sf-secondary:focus-visible, .dsh-sf-icon-btn:focus-visible, .dsh-sf-link:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.dsh-sf-toggle svg { flex: none; }
.dsh-sf-star { min-height: 36px; }
.dsh-sf-backdrop { position: fixed; inset: 0; z-index: 9999; display: flex; align-items: center; justify-content: center; padding: 16px; background: color-mix(in srgb, var(--dsw-alias-label-primary) 28%, transparent); }
.dsh-sf-panel { width: min(680px, 100%); max-height: calc(100vh - 32px); max-height: calc(100dvh - 32px); overflow: auto; padding: 18px 20px; border-radius: 14px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); box-shadow: 0 18px 48px color-mix(in srgb, var(--dsw-alias-label-primary) 24%, transparent); font-size: 14px; line-height: 1.5; }
.dsh-sf-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.dsh-sf-title { font-size: 16px; font-weight: 700; letter-spacing: .01em; }
.dsh-sf-subtitle { margin-top: 2px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dsh-sf-icon-btn { flex: none; display: inline-flex; align-items: center; justify-content: center; min-width: 34px; min-height: 34px; border: 0; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 22px; line-height: 1; padding: 2px 8px 4px; cursor: pointer; }
.dsh-sf-icon-btn:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.dsh-sf-form { display: flex; flex-direction: column; gap: 12px; }
.dsh-sf-grid { display: grid; grid-template-columns: 1fr; gap: 12px; }
.dsh-sf-field { display: flex; flex-direction: column; min-width: 0; }
.dsh-sf-label { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 4px; font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.dsh-sf-label label { cursor: pointer; }
.dsh-sf-extra { font-weight: 400; font-size: 11px; color: var(--dsw-alias-label-secondary); }
.dsh-sf-over { color: var(--dsw-alias-state-error-primary); font-weight: 600; }
.dsh-sf-input { width: 100%; margin: 0; padding: 8px 10px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font: inherit; font-size: 14px; line-height: 1.45; transition: border-color .15s ease, box-shadow .15s ease; }
.dsh-sf-input::placeholder { color: var(--dsw-alias-label-secondary); opacity: .8; }
.dsh-sf-input:focus { outline: none; border-color: var(--dsw-alias-brand-primary); box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-brand-primary) 22%, transparent); }
.dsh-sf-input[aria-invalid="true"] { border-color: var(--dsw-alias-state-error-primary); }
.dsh-sf-input:disabled { opacity: .6; cursor: not-allowed; }
textarea.dsh-sf-input { resize: vertical; min-height: 112px; }
.dsh-sf-channel { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; align-self: flex-start; max-width: 100%; padding: 6px 9px; border-radius: 8px; background: var(--dsw-alias-bg-layer-2); font-size: 12px; line-height: 1.4; }
.dsh-sf-channel-label { color: var(--dsw-alias-label-secondary); }
.dsh-sf-channel-value { color: var(--dsw-alias-brand-primary); font-weight: 600; overflow-wrap: anywhere; }
.dsh-sf-note { margin: 0; font-size: 12px; line-height: 1.55; color: var(--dsw-alias-label-secondary); }
.dsh-sf-error { margin: 0; padding: 9px 11px; border-radius: 8px; background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent); color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.dsh-sf-error-title { font-weight: 600; }
.dsh-sf-error-detail { margin-top: 4px; font-size: 11px; color: var(--dsw-alias-label-secondary); white-space: pre-wrap; user-select: text; }
.dsh-sf-actions { display: flex; justify-content: flex-end; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 2px; }
.dsh-sf-primary, .dsh-sf-secondary { display: inline-flex; align-items: center; justify-content: center; min-height: 36px; border-radius: 8px; padding: 8px 14px; font: inherit; font-size: 13px; font-weight: 600; line-height: 1.3; text-decoration: none; cursor: pointer; }
.dsh-sf-primary { border: 1px solid var(--dsw-alias-label-primary); background: var(--dsw-alias-label-primary); color: var(--dsw-alias-bg-base); }
.dsh-sf-primary:hover:not(:disabled) { opacity: .9; }
.dsh-sf-secondary { border: 1px solid var(--dsw-alias-border-l2); background: transparent; color: var(--dsw-alias-label-primary); }
.dsh-sf-secondary:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); }
.dsh-sf-primary:disabled { opacity: .55; cursor: not-allowed; }
.dsh-sf-success { display: flex; flex-direction: column; gap: 10px; }
.dsh-sf-success:focus { outline: none; }
.dsh-sf-success-title { font-size: 15px; font-weight: 700; color: var(--dsw-alias-state-success-primary); }
.dsh-sf-message { margin: 0; padding: 9px 11px; border-radius: 8px; background: var(--dsw-alias-bg-layer-2); font-size: 12px; line-height: 1.55; white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; }
.dsh-sf-meta { font-size: 11px; line-height: 1.5; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.dsh-sf-link { color: var(--dsw-alias-brand-primary); text-decoration: underline; overflow-wrap: anywhere; }
@media (min-width: 560px) { .dsh-sf-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } }
    @media (max-width: 720px) { .dsh-sf-toggle { padding: 4px 6px; } .dsh-sf-label { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0; } }
    @media (max-width: 559px) { .dsh-sf-backdrop { padding: 8px; } .dsh-sf-panel { padding: 14px; max-height: calc(100vh - 16px); max-height: calc(100dvh - 16px); } .dsh-sf-actions { justify-content: stretch; } .dsh-sf-actions .dsh-sf-primary, .dsh-sf-actions .dsh-sf-secondary { flex: 1 1 auto; } }
@media (pointer: coarse) { .dsh-sf-toggle, .dsh-sf-primary, .dsh-sf-secondary, .dsh-sf-icon-btn { min-height: 44px; } .dsh-sf-icon-btn { min-width: 44px; } .dsh-sf-input { font-size: 16px; } }
@media (prefers-reduced-motion: reduce) { .dsh-sf-toggle, .dsh-sf-input { transition: none; } }
    ` + SciDataWallpaper.STYLES;

    // One shared <style> element in document.head instead of an inline <style>
    // per render: the feedback + video-page stylesheet is parsed once per
    // document (0.3.5 removed the old ~46 KB in-tab dashboard stylesheet).
    // 0.3.16: hot-reloaded plugins keep the previous <style id="dsh-sd-styles">
    // in the host document; returning early left the new embedded panel DOM
    // unstyled (raw text / broken layout / missing video). Always refresh the
    // stylesheet when its content or version changed.
    const STYLES_ID = 'dsh-sd-styles';
    const STYLES_VERSION = '0.3.40';
    function ensureStyles() {
      if (typeof document === 'undefined' || !document.head) return undefined;
      const existing = document.getElementById(STYLES_ID);
      if (existing) {
        try {
          if (existing.getAttribute('data-version') !== STYLES_VERSION || existing.textContent !== STYLES) {
            existing.textContent = STYLES;
            existing.setAttribute('data-version', STYLES_VERSION);
          }
        } catch (error) { /* non-DOM hosts */ }
        return undefined;
      }
      try {
        const el = document.createElement('style');
        el.id = STYLES_ID;
        el.setAttribute('data-version', STYLES_VERSION);
        el.textContent = STYLES;
        document.head.appendChild(el);
      } catch (error) { /* non-DOM hosts */ }
      return undefined;
    }

    function encodePayload(input) {
      const json = JSON.stringify(input);
      const bytes = new TextEncoder().encode(json);
      let binary = '';
      const chunkSize = 0x8000;
      for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        binary += String.fromCharCode.apply(null, bytes.subarray(offset, offset + chunkSize));
      }
      const base64 = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      return 'b64:' + base64;
    }

    // Keep these normalisers in lock-step with feedbackService.ts. A parity
    // test feeds adversarial Unicode through both implementations.
    const INVISIBLE_FORMAT_CONTROLS = /[\u061C\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
    function normalizeTitle(value) {
      return value
        .replace(INVISIBLE_FORMAT_CONTROLS, '')
        .replace(/[\u0000-\u001F\u007F-\u009F]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    }

    function normalizeDetails(value) {
      return value
        .replace(/\r\n?/g, '\n')
        .replace(INVISIBLE_FORMAT_CONTROLS, '')
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '')
        .trim();
    }

    function normalizeContact(value) {
      return normalizeTitle(value);
    }

    function validateDraft(draft, t) {
      const title = normalizeTitle(draft.title);
      if (title.length < 3 || title.length > 120) return { field: 'title', error: t('validation.title') };
      const details = normalizeDetails(draft.details);
      if (details.length < 5 || details.length > 8000) return { field: 'details', error: t('validation.details') };
      const contact = normalizeContact(draft.contact);
      if (contact.length > 200) return { field: 'contact', error: t('validation.contact') };
      return {
        payload: {
          category: draft.category,
          title,
          details,
          ...(contact.length > 0 ? { contact } : {}),
        },
      };
    }

    function parseEnvelope(result) {
      if (!result || typeof result !== 'object' || typeof result.text !== 'string') return null;
      try {
        const parsed = JSON.parse(result.text);
        if (!parsed || typeof parsed !== 'object' || parsed.schema !== UI_SCHEMA || typeof parsed.ok !== 'boolean') return null;
        return parsed;
      } catch {
        return null;
      }
    }

    function buildGithubIssueUrl(info, payload, receipt) {
      if (!info || typeof info.repository !== 'string') return null;
      const parts = info.repository.split('/');
      if (parts.length !== 2) return null;
      const owner = parts[0];
      const repo = parts[1];
      if (!GITHUB_OWNER.test(owner) || !GITHUB_REPO.test(repo) || repo === '.' || repo === '..') return null;
      const plugin = info.plugin && typeof info.plugin === 'object' ? info.plugin : null;
      if (!plugin || typeof plugin.name !== 'string' || typeof plugin.version !== 'string') return null;
      if (typeof receipt.id !== 'string' || typeof receipt.createdAt !== 'string') return null;
      const lines = [
        payload.details,
        '',
        '---',
        '**Feedback ID:** ' + receipt.id,
        '**Category:** ' + payload.category,
        '**Submitted from:** DSH · ' + plugin.name + ' ' + plugin.version,
        '**Created:** ' + receipt.createdAt,
      ];
      if (payload.contact !== undefined) lines.push('**Contact:** ' + payload.contact);
      const url = new URL('https://github.com/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo) + '/issues/new');
      url.searchParams.set('title', '[' + payload.category + '] ' + payload.title);
      url.searchParams.set('body', lines.join('\n'));
      if (Array.isArray(info.labels) && info.labels.length > 0 && info.labels.every((label) => typeof label === 'string')) {
        url.searchParams.set('labels', info.labels.join(','));
      }
      const href = url.toString();
      return href.length > GITHUB_URL_MAX ? null : href;
    }

    // Open the prefilled GitHub issue in a new tab. A real window handle is kept
    // (no "noopener" feature flag) so a popup block can be reported truthfully;
    // `opener` is severed immediately before the new page can script back. The
    // href is always the https://github.com/<owner>/<repo>/issues/new URL that
    // buildGithubIssueUrl just validated.
    function openGithubIssue(href) {
      try {
        if (typeof window === 'undefined' || typeof window.open !== 'function') return false;
        const opened = window.open(href, '_blank');
        if (!opened) return false;
        try { opened.opener = null; } catch (error) { /* cross-origin handles may refuse writes */ }
        return true;
      } catch (error) {
        return false;
      }
    }

    // The entry lives on the plugin detail page, so it must stay silent for
    // every other bundle, row and official plugin the same slot serves.
    const PACKAGE_NAME = 'dsh-scidata-plugin';
    const PACKAGE_ROWS = ['scidata'];
    function isOwnSubject(subject) {
      if (!subject || typeof subject !== 'object') return true;
      if (subject.kind === 'bundle') {
        return !!subject.pkg && subject.pkg.name === PACKAGE_NAME;
      }
      if (subject.kind === 'row') {
        const row = subject.row && typeof subject.row === 'object' ? subject.row : {};
        if (row.moduleName === PACKAGE_NAME) return true;
        if (PACKAGE_ROWS.includes(String(row.rowId || ''))) return true;
        return !!subject.pkg && subject.pkg.name === PACKAGE_NAME;
      }
      if (subject.kind === 'item') {
        return PACKAGE_ROWS.includes(String(subject.id || ''));
      }
      return false;
    }

    // shell.overlay is root-scoped, so the button selects the conversation it
    // submits through from the standard useSessions hook. Prefer the Session
    // retained by the main view; fall back to the newest ordinary Session.
    const EMPTY_SESSION_LIST = { ids: [], byId: {}, phase: 'ready', projectionsBySession: {} };
    function useNoSessions(selector) {
      return selector(EMPTY_SESSION_LIST);
    }
    function selectFeedbackSession(list) {
      if (!list || typeof list !== 'object') return undefined;
      const byId = list.byId && typeof list.byId === 'object' ? list.byId : {};
      const rows = Object.values(byId).filter((row) => row && typeof row === 'object');
      const viewed = rows.find((row) => row.retainedBy && typeof row.retainedBy === 'object' && (row.retainedBy.mainView || 0) > 0);
      if (viewed && typeof viewed.id === 'string' && viewed.id.length > 0) return viewed.id;
      const ids = Array.isArray(list.ids) ? list.ids : [];
      for (let index = ids.length - 1; index >= 0; index -= 1) {
        const row = byId[ids[index]];
        if (!row || typeof row.id !== 'string' || row.id.length === 0) continue;
        if (row.origin === 'subagent' || row.origin === 'side') continue;
        return row.id;
      }
      return undefined;
    }

        function FeedbackDock(props) {
      const t = props.t;
      const submitFeedback = props.submitFeedback;
      const loadFeedbackInfo = props.loadFeedbackInfo;
      const createFeedbackSession = props.createFeedbackSession;
      const useSessions = typeof props.useSessions === 'function' ? props.useSessions : useNoSessions;
      const sessionId = useSessions(selectFeedbackSession);
      const [open, setOpen] = useState(false);
      const [category, setCategory] = useState('bug');
      const [title, setTitle] = useState('');
      const [details, setDetails] = useState('');
      const [contact, setContact] = useState('');
      const [submitting, setSubmitting] = useState(false);
      const [validationError, setValidationError] = useState(null);
      const [error, setError] = useState(null);
      const [result, setResult] = useState(null);
      const [channelInfo, setChannelInfo] = useState(null);
      const buttonRef = useRef(null);
      const panelRef = useRef(null);
      const resultRef = useRef(null);
      const titleRef = useRef(null);
      const detailsRef = useRef(null);
      const contactRef = useRef(null);

      useEffect(() => {
        let cancelled = false;
        if (typeof loadFeedbackInfo !== 'function' || typeof sessionId !== 'string' || sessionId.length === 0) return undefined;
        Promise.resolve()
          .then(() => loadFeedbackInfo(sessionId))
          .then((info) => {
            if (cancelled || !info || typeof info !== 'object') return;
            if (info.kind !== 'info' || !CHANNELS.includes(info.channel)) return;
            setChannelInfo(info);
          })
          .catch(() => {});
        return () => { cancelled = true; };
      }, [loadFeedbackInfo, sessionId]);

      useEffect(() => {
        if (open && result !== null && resultRef.current && typeof resultRef.current.focus === 'function') {
          resultRef.current.focus();
        }
      }, [result, open]);

      const closePanel = useCallback(() => {
        // Closing never cancels an in-flight submission: the request owns its
        // state here and finishes in the background. Reopening shows progress
        // or the final result, so the submit button can stay locked meanwhile.
        setOpen(false);
        setValidationError(null);
        setError(null);
        setResult(null);
        if (buttonRef.current && typeof buttonRef.current.focus === 'function') buttonRef.current.focus();
      }, []);

      const toggle = useCallback(() => {
        if (open) {
          closePanel();
        } else {
          setOpen(true);
          setError(null);
          setValidationError(null);
        }
      }, [open, closePanel]);

      const onKeyDown = useCallback((event) => {
        if (!open) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          closePanel();
          return;
        }
        if (event.key !== 'Tab' || !panelRef.current) return;
        const focusable = Array.from(panelRef.current.querySelectorAll(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]',
        ));
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement;
        if (event.shiftKey && (active === first || !panelRef.current.contains(active))) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && (active === last || !panelRef.current.contains(active))) {
          event.preventDefault();
          first.focus();
        }
      }, [open, closePanel]);

      const onTitleChange = useCallback((event) => {
        setTitle(event.target.value);
        if (validationError && validationError.field === 'title') setValidationError(null);
      }, [validationError]);

      const onDetailsChange = useCallback((event) => {
        setDetails(event.target.value);
        if (validationError && validationError.field === 'details') setValidationError(null);
      }, [validationError]);

      const onContactChange = useCallback((event) => {
        setContact(event.target.value);
        if (validationError && validationError.field === 'contact') setValidationError(null);
      }, [validationError]);

      const showStructuredError = useCallback((code, message) => {
        const key = typeof code === 'string' && code.length > 0 ? 'error.code.' + code : '';
        const translated = key ? t(key) : '';
        const title = translated && translated !== key ? translated : t('error.generic');
        const detail = (code ? '[' + code + '] ' : '') + (typeof message === 'string' ? message : '');
        setError({ title, detail: detail.trim() });
      }, [t]);

      const handleSubmit = useCallback(async (event) => {
        event.preventDefault();
        if (submitting) return;
        setValidationError(null);
        setError(null);
        const checked = validateDraft({ category, title, details, contact }, t);
        if (checked.error) {
          setValidationError({ field: checked.field, error: checked.error });
          const target = checked.field === 'title' ? titleRef : checked.field === 'details' ? detailsRef : contactRef;
          if (target.current && typeof target.current.focus === 'function') target.current.focus();
          return;
        }
        setSubmitting(true);
        try {
          let targetSessionId = sessionId;
          if (typeof targetSessionId !== 'string' || targetSessionId.length === 0) {
            if (typeof createFeedbackSession !== 'function') {
              setError({ title: t('error.noSession'), detail: '' });
              return;
            }
            targetSessionId = await createFeedbackSession();
          }
          if (typeof targetSessionId !== 'string' || targetSessionId.length === 0) {
            setError({ title: t('error.noSession'), detail: '' });
            return;
          }
          const response = await submitFeedback(targetSessionId, checked.payload);
          if (!response || typeof response !== 'object') {
            setError({ title: t('error.noResult'), detail: '' });
            return;
          }
          const envelope = parseEnvelope(response);
          if (envelope && envelope.ok === true) {
            if (envelope.kind === 'result' && envelope.result && typeof envelope.result === 'object') {
              const receipt = envelope.result;
              if (receipt.channel === 'local' && typeof receipt.id === 'string') {
                setTitle('');
                setDetails('');
                setContact('');
                setResult({ kind: 'local', id: receipt.id });
              } else if (receipt.channel === 'webhook' && typeof receipt.id === 'string') {
                setTitle('');
                setDetails('');
                setContact('');
                setResult({ kind: 'webhook', id: receipt.id, statusCode: receipt.statusCode });
              } else if (receipt.channel === 'github' && typeof receipt.id === 'string') {
                const href = buildGithubIssueUrl(
                  { repository: receipt.repository, labels: receipt.labels, plugin: receipt.plugin || (channelInfo && channelInfo.plugin) },
                  checked.payload,
                  receipt,
                );
                if (href === null) {
                  setError({ title: t('error.githubLink'), detail: '' });
                  return;
                }
                setTitle('');
                setDetails('');
                setContact('');
                // GitHub is the default channel: hand the prefilled issue straight
                // to the browser. If the popup is blocked, the receipt keeps a
                // prominent "Open issue on GitHub" button so submission still works.
                const opened = openGithubIssue(href);
                setResult({ kind: 'github', id: receipt.id, href, opened });
              } else {
                setError({ title: t('error.generic'), detail: '' });
              }
            } else {
              setError({ title: t('error.generic'), detail: '' });
            }
            return;
          }
          if (envelope && envelope.ok === false) {
            const hostError = envelope.error && typeof envelope.error === 'object' ? envelope.error : {};
            showStructuredError(hostError.code, hostError.message);
            return;
          }
          // Compatibility with an older host that returned plain receipt text.
          if (response.kind === 'success') {
            const text = typeof response.text === 'string' && response.text.trim().length > 0
              ? response.text
              : t('successFallback');
            setTitle('');
            setDetails('');
            setContact('');
            setResult({ kind: 'legacy', text });
          } else if (response.kind === 'error') {
            setError({
              title: t('error.generic'),
              detail: typeof response.text === 'string' && response.text.trim().length > 0 ? response.text : '',
            });
          } else {
            setError({ title: t('error.generic'), detail: '' });
          }
        } catch (caught) {
          setError({
            title: t('error.generic'),
            detail: caught && typeof caught.message === 'string' ? caught.message : String(caught || ''),
          });
        } finally {
          setSubmitting(false);
        }
      }, [category, title, details, contact, submitting, sessionId, createFeedbackSession, submitFeedback, t, channelInfo, showStructuredError]);

      const sendAnother = useCallback(() => {
        setResult(null);
        setError(null);
        setValidationError(null);
      }, []);

      const normalizedTitle = normalizeTitle(title);
      const normalizedDetails = normalizeDetails(details);
      const normalizedContact = normalizeContact(contact);
      const titleOver = normalizedTitle.length > 120;
      const detailsOver = normalizedDetails.length > 8000;
      const contactOver = normalizedContact.length > 200;
      const invalidField = validationError ? validationError.field : null;

      const channel = channelInfo && CHANNELS.includes(channelInfo.channel) ? channelInfo.channel : 'unknown';
      const channelKey = channel === 'unknown' ? 'channel.unknown' : 'channel.' + channel;
      const privacyKey = channel === 'unknown' ? 'privacy.unknown' : 'privacy.' + channel;

      const legacyLines = result && result.kind === 'legacy'
        ? result.text.split('\n').map((line, index) => {
            const isLink = /^https:\/\/github\.com\/\S+$/.test(line.trim());
            if (!isLink) return h('div', { key: index }, line);
            const href = line.trim();
            return h('div', { key: index }, h('a', {
              className: 'dsh-sf-link',
              href,
              target: '_blank',
              rel: 'noopener noreferrer',
            }, href));
          })
        : null;
      const isLegacyGithub = result && result.kind === 'legacy' && /^https:\/\/github\.com\/[^\s]+\/issues\/new\?/m.test(result.text);

      const channelValue = h('span', { className: 'dsh-sf-channel-value' }, t(channelKey));
      let resultTitle = '';
      let resultBody = null;
      let resultHint = null;
      let resultMeta = '';
      if (result) {
        if (result.kind === 'local') {
          resultTitle = t('localSavedTitle');
          resultBody = h('p', { className: 'dsh-sf-message' }, t('localSavedBody'));
          resultMeta = t('feedbackId') + ': ' + result.id;
        } else if (result.kind === 'webhook') {
          resultTitle = t('webhookTitle');
          const status = typeof result.statusCode === 'number' ? String(result.statusCode) : '2xx';
          resultBody = h('p', { className: 'dsh-sf-message' }, t('webhookBody').replace('{status}', status));
          resultMeta = t('feedbackId') + ': ' + result.id;
        } else if (result.kind === 'github') {
          resultTitle = t('githubReadyTitle');
          resultHint = h('p', { className: 'dsh-sf-note' }, t(result.opened ? 'githubOpenedHint' : 'githubBlockedHint'));
          resultBody = h('p', { className: 'dsh-sf-message' }, h('a', {
            className: 'dsh-sf-link',
            href: result.href,
            target: '_blank',
            rel: 'noopener noreferrer',
          }, result.href));
          resultMeta = t('feedbackId') + ': ' + result.id;
        } else {
          resultTitle = t(isLegacyGithub ? 'githubReadyTitle' : 'successTitle');
          resultBody = h('div', { className: 'dsh-sf-message' }, legacyLines);
          resultHint = isLegacyGithub ? h('p', { className: 'dsh-sf-note' }, t('githubReadyHint')) : null;
        }
      }

      const closeLabel = submitting ? t('closeWhileSubmitting') : t('close');
      if (!isOwnSubject(props.subject)) return null;

      return h('div', { className: 'dsh-sf-root', onKeyDown },
        ensureStyles(),
        h('button', {
          ref: buttonRef,
          type: 'button',
          className: 'dsh-sf-toggle',
          'aria-expanded': open,
          'aria-controls': PANEL_ID,
          'aria-haspopup': 'dialog',
          'aria-label': t('buttonAria'),
          title: t('buttonAria'),
          onClick: toggle,
        },
          h('svg', {
            viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor',
            strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
          }, h('path', { d: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z' })),
          h('span', { className: 'dsh-sf-label' }, t('button'))
        ),
        h('a', {
          className: 'dsh-sf-toggle dsh-sf-star',
          href: STAR_URL,
          target: '_blank',
          rel: 'noopener noreferrer',
          'aria-label': t('starButtonAria'),
          title: t('starButtonAria'),
        },
          h('svg', {
            viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor',
            strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
          }, h('path', { d: 'm12 2 3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z' })),
          h('span', { className: 'dsh-sf-label' }, t('starButton'))
        ),
        open ? h('div', {
          className: 'dsh-sf-backdrop',
          onClick: (event) => { if (event.target === event.currentTarget) closePanel(); },
        },
          h('section', {
            ref: panelRef,
            id: PANEL_ID,
            className: 'dsh-sf-panel',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': TITLE_ID,
            'aria-describedby': SUBTITLE_ID,
            'aria-busy': submitting,
          },
            h('div', { className: 'dsh-sf-head' },
              h('div', null,
                h('div', { id: TITLE_ID, className: 'dsh-sf-title' }, t('dialogTitle')),
                h('div', { id: SUBTITLE_ID, className: 'dsh-sf-subtitle' }, t('subtitle'))
              ),
              h('button', {
                type: 'button',
                className: 'dsh-sf-icon-btn',
                'aria-label': closeLabel,
                title: closeLabel,
                onClick: closePanel,
              }, '×')
            ),
            result
              ? h('div', { className: 'dsh-sf-success', role: 'status', 'aria-live': 'polite', tabIndex: -1, ref: resultRef },
                  h('div', { className: 'dsh-sf-success-title' }, resultTitle),
                  resultBody,
                  resultHint,
                  resultMeta ? h('div', { className: 'dsh-sf-meta' }, resultMeta) : null,
                  h('div', { className: 'dsh-sf-actions' },
                    h('button', { type: 'button', className: 'dsh-sf-secondary', onClick: sendAnother }, t('sendAnother')),
                    result.kind === 'github'
                      ? h('a', {
                          className: 'dsh-sf-primary',
                          href: result.href,
                          target: '_blank',
                          rel: 'noopener noreferrer',
                        }, t('githubOpen'))
                      : null,
                    h('button', { type: 'button', className: result.kind === 'github' ? 'dsh-sf-secondary' : 'dsh-sf-primary', onClick: closePanel }, t('close'))
                  )
                )
              : h('form', { className: 'dsh-sf-form', onSubmit: handleSubmit, noValidate: true },
                  h('div', { className: 'dsh-sf-channel' },
                    h('span', { className: 'dsh-sf-channel-label' }, t('channelLabel')),
                    channelValue
                  ),
                  h('div', { className: 'dsh-sf-grid' },
                    h('div', { className: 'dsh-sf-field' },
                      h('div', { className: 'dsh-sf-label' },
                        h('label', { htmlFor: 'dsh-sf-category' }, t('categoryLabel'))
                      ),
                      h('select', {
                        id: 'dsh-sf-category',
                        name: 'category',
                        className: 'dsh-sf-input',
                        value: category,
                        disabled: submitting,
                        onChange: (event) => setCategory(event.target.value),
                      }, CATEGORIES.map((item) => h('option', { key: item, value: item }, t('category.' + item))))
                    ),
                    h('div', { className: 'dsh-sf-field' },
                      h('div', { className: 'dsh-sf-label' },
                        h('label', { htmlFor: 'dsh-sf-contact' }, t('fieldContact'), ' ', h('span', { className: 'dsh-sf-extra' }, '(' + t('optional') + ')')),
                        h('span', { className: 'dsh-sf-extra' + (contactOver ? ' dsh-sf-over' : ''), 'aria-hidden': 'true' }, normalizedContact.length + '/200')
                      ),
                      h('input', {
                        ref: contactRef,
                        id: 'dsh-sf-contact',
                        name: 'contact',
                        className: 'dsh-sf-input',
                        type: 'text',
                        value: contact,
                        placeholder: t('contactPlaceholder'),
                        disabled: submitting,
                        autoComplete: 'off',
                        'aria-invalid': invalidField === 'contact' ? 'true' : undefined,
                        'aria-describedby': invalidField === 'contact' ? VALIDATION_ID : undefined,
                        onChange: onContactChange,
                      })
                    )
                  ),
                  h('div', { className: 'dsh-sf-field' },
                    h('div', { className: 'dsh-sf-label' },
                      h('label', { htmlFor: 'dsh-sf-title' }, t('fieldTitle'), ' ', h('span', { className: 'dsh-sf-extra', 'aria-hidden': 'true' }, '*')),
                      h('span', { className: 'dsh-sf-extra' + (titleOver ? ' dsh-sf-over' : ''), 'aria-hidden': 'true' }, normalizedTitle.length + '/120')
                    ),
                    h('input', {
                      ref: titleRef,
                      id: 'dsh-sf-title',
                      name: 'title',
                      className: 'dsh-sf-input',
                      type: 'text',
                      value: title,
                      placeholder: t('titlePlaceholder'),
                      required: true,
                      disabled: submitting,
                      autoFocus: true,
                      autoComplete: 'off',
                      'aria-invalid': invalidField === 'title' ? 'true' : undefined,
                      'aria-describedby': invalidField === 'title' ? VALIDATION_ID : undefined,
                      onChange: onTitleChange,
                    })
                  ),
                  h('div', { className: 'dsh-sf-field' },
                    h('div', { className: 'dsh-sf-label' },
                      h('label', { htmlFor: 'dsh-sf-details' }, t('fieldDetails'), ' ', h('span', { className: 'dsh-sf-extra', 'aria-hidden': 'true' }, '*')),
                      h('span', { className: 'dsh-sf-extra' + (detailsOver ? ' dsh-sf-over' : ''), 'aria-hidden': 'true' }, normalizedDetails.length + '/8000')
                    ),
                    h('textarea', {
                      ref: detailsRef,
                      id: 'dsh-sf-details',
                      name: 'details',
                      className: 'dsh-sf-input',
                      value: details,
                      placeholder: t('detailsPlaceholder'),
                      required: true,
                      disabled: submitting,
                      'aria-invalid': invalidField === 'details' ? 'true' : undefined,
                      'aria-describedby': invalidField === 'details' ? VALIDATION_ID : undefined,
                      onChange: onDetailsChange,
                    })
                  ),
                  h('p', { className: 'dsh-sf-note' }, t(privacyKey)),
                  validationError !== null ? h('p', { id: VALIDATION_ID, className: 'dsh-sf-error', role: 'alert' }, validationError.error) : null,
                  error !== null ? h('div', { className: 'dsh-sf-error', role: 'alert' },
                    h('div', { className: 'dsh-sf-error-title' }, error.title),
                    error.detail ? h('div', { className: 'dsh-sf-error-detail' }, error.detail) : null
                  ) : null,
                  h('div', { className: 'dsh-sf-actions' },
                    h('button', { type: 'button', className: 'dsh-sf-secondary', onClick: closePanel }, submitting ? t('closeWhileSubmitting') : t('cancel')),
                    h('button', { type: 'submit', className: 'dsh-sf-primary', disabled: submitting }, submitting ? t('submitting') : t('submit'))
                  )
                )
          )
        ) : null
      );
    }

    return {
      inject: ['slots', 'locale', 'remote', 'remote.commands', 'sessions'],
      apply(ctx) {
        const t = ctx.locale.bind(NS);
        ctx.effect(() => ctx.locale.register(NS, { zh, en }));

        const executeForSession = (sessionId, line) => ctx.remote.commands.execute(sessionId, line, []);

        const submitForSession = async (sessionId, payload) => {
          let response;
          try {
            response = await executeForSession(sessionId, '/scidata-feedback ui:' + encodePayload(payload));
          } catch (caught) {
            return {
              kind: 'error',
              text: t('error.transport') + (caught && caught.message ? caught.message : String(caught)),
            };
          }
          if (!response || response.ok !== true) {
            const detail = response && response.error
              ? (response.error.code ? response.error.code + ': ' : '') + (response.error.message || '')
              : '';
            return { kind: 'error', text: t('error.transport') + (detail || t('error.generic')) };
          }
          if (!response.value || !response.value.result) {
            return { kind: 'error', text: t('error.unknownCommand') };
          }
          return response.value.result;
        };

        const loadFeedbackInfoForSession = async (sessionId) => {
          try {
            const response = await executeForSession(sessionId, '/scidata-feedback ui:info');
            if (!response || response.ok !== true || !response.value || !response.value.result) return null;
            const envelope = parseEnvelope(response.value.result);
            return envelope && envelope.ok === true && envelope.kind === 'info' ? envelope : null;
          } catch {
            return null;
          }
        };

        // System-level floating window bridge: the host command
        // `/scidata-floating open` starts (or reuses) the detached loopback
        // server + native WebView2 window. Read-only: it only replays the live
        // audit artifacts and never edits data.
        const openFloatingForSession = async (sessionId) => {
          try {
            const response = await executeForSession(sessionId, '/scidata-floating open');
            if (!response || response.ok !== true) {
              const detail = response && response.error
                ? [response.error.code, response.error.message].filter(Boolean).join(' ')
                : 'empty response';
              return { ok: false, text: String(detail || 'rejected').slice(0, 400) };
            }
            const result = response.value && response.value.result;
            if (!result) return { ok: false, text: 'empty result' };
            const text = String(result.text || '');
            return { ok: result.kind === 'success', text: text.length > 6000 ? text.slice(0, 6000) : text };
          } catch (error) {
            return { ok: false, text: String((error && error.message) || error).slice(0, 300) };
          }
        };

        ctx.slots.inject('plugins.detail.actions', () => ctx.slots.register({
          name: 'plugins.detail.actions',
          id: 'scidata-feedback',
          order: 10,
          locale: NS,
          inject: () => ({
            submitFeedback: (sessionId, payload) => submitForSession(sessionId, payload),
            loadFeedbackInfo: (sessionId) => loadFeedbackInfoForSession(sessionId),
            createFeedbackSession: () => ctx.sessions.create(),
          }),
        }, FeedbackDock));

        // DSH builds the 对话 / 轨迹 / 上下文 row from conversation.view.
        // Registering a real view is the supported way to place 数据面板 in
        // that exact tablist. 0.3.5: the view is the full-page immersive video
        // tab (no buttons) and opening/clicking it restores the 0.3.4 system
        // floating window; the old 0.3.3 in-tab dashboard and detail section
        // are removed so old and new panels can never mix.
        ctx.slots.inject('conversation.view', () => ctx.slots.register({
          name: 'conversation.view',
          id: 'scidata-dashboard',
          order: 20,
          label: () => t('dashboardEntry'),
          locale: NS,
          inject: (sessionId) => ({ sessionId, openFloating: openFloatingForSession }),
        }, SciDataWallpaper.DashboardVideoView));
      },
    };
  },
});
