window.__ModuleLoader__.load({
  id: 'dsh-scidata-plugin',
  factory(require) {
    'use strict';

    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useMemo, useRef, useState } = React;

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

    // END GENERATED DASHBOARD DATA

    const zh = {
      button: '反馈意见 / Feedback',
      buttonAria: '打开 SciData 反馈表单（提交后跳转 GitHub 提交 Issue）',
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
    };

    const en = {
      button: 'Feedback / 反馈意见',
      buttonAria: 'Open the SciData feedback form (submits via a prefilled GitHub issue)',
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
    };

    // Only host theme tokens and non-literal CSS keywords are used here, so
    // the toggle, modal and controls follow DSH's light and dark themes.
    const STYLES = `
    .dsh-sf-root { position: relative; z-index: 1; order: 1; display: inline-flex; align-items: center; column-gap: 8px; max-width: 100%; box-sizing: border-box; font-family: inherit; color: var(--dsw-alias-label-primary); }
    .dsh-sf-root *, .dsh-sf-root *::before, .dsh-sf-root *::after { box-sizing: border-box; }
    .dsh-sf-toggle { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 28px; padding: 4px 10px; border-radius: 8px; border: 1px solid var(--dsw-alias-border-l2); background: transparent; color: var(--dsw-alias-brand-primary); font: inherit; font-size: 12px; font-weight: 600; line-height: 1.3; white-space: nowrap; cursor: pointer; transition: border-color .15s ease, background .15s ease, box-shadow .15s ease; }
.dsh-sf-toggle:hover { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-layer-2); }
.dsh-sf-toggle:focus-visible, .dsh-sf-primary:focus-visible, .dsh-sf-secondary:focus-visible, .dsh-sf-icon-btn:focus-visible, .dsh-sf-link:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.dsh-sf-toggle svg { flex: none; }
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
    .dsh-sd-video-page { position: relative; display: flex; align-items: stretch; justify-content: center; width: 100%; height: 100%; min-height: 100%; flex: 1 1 auto; align-self: stretch; overflow: hidden; isolation: isolate; padding: 0; background: var(--dsw-alias-bg-base, Canvas); color: var(--dsw-alias-label-primary); contain: layout paint style; }
    .dsh-sd-video-page *, .dsh-sd-video-page *::before, .dsh-sd-video-page *::after { box-sizing: border-box; }
    .dsh-sd-video-fallback { position: absolute; inset: 0; overflow: hidden; background: radial-gradient(120% 92% at 16% 10%, color-mix(in srgb, var(--dsw-alias-brand-primary) 30%, transparent), transparent 60%), radial-gradient(96% 82% at 84% 22%, color-mix(in srgb, var(--dsw-alias-state-success-primary) 22%, transparent), transparent 62%), radial-gradient(110% 90% at 52% 108%, color-mix(in srgb, var(--dsw-alias-state-warn-primary) 24%, transparent), transparent 66%), linear-gradient(150deg, var(--dsw-alias-bg-base, Canvas), var(--dsw-alias-bg-layer-1, Canvas)); }
    .dsh-sd-video-orb { position: absolute; display: block; border-radius: 50%; filter: blur(52px); opacity: .58; animation: dsh-sd-orb 18s ease-in-out infinite alternate; }
    .dsh-sd-video-orb.is-a { width: 46vmin; height: 46vmin; left: 6%; top: 8%; background: color-mix(in srgb, var(--dsw-alias-brand-primary) 58%, transparent); }
    .dsh-sd-video-orb.is-b { width: 38vmin; height: 38vmin; right: 4%; top: 16%; background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 48%, transparent); animation-delay: -6s; }
    .dsh-sd-video-orb.is-c { width: 44vmin; height: 44vmin; left: 34%; bottom: -12%; background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 46%, transparent); animation-delay: -11s; }
    .dsh-sd-video-grid { position: absolute; inset: 0; opacity: .5; background-image: linear-gradient(color-mix(in srgb, var(--dsw-alias-label-primary) 7%, transparent) 1px, transparent 1px), linear-gradient(90deg, color-mix(in srgb, var(--dsw-alias-label-primary) 7%, transparent) 1px, transparent 1px); background-size: 46px 46px; -webkit-mask-image: radial-gradient(72% 72% at 50% 48%, Canvas, transparent); mask-image: radial-gradient(72% 72% at 50% 48%, Canvas, transparent); }
    .dsh-sd-video-stage { position: relative; flex: 1 1 auto; display: flex; align-items: center; justify-content: center; width: 100%; height: 100%; min-width: 0; min-height: 0; overflow: hidden; isolation: isolate; container-type: size; border-radius: 0; background: transparent; box-shadow: none; }
    .dsh-sd-video-fit { position: absolute; left: 50%; top: 50%; z-index: 1; transform: translate(-50%, -50%); width: min(100cqw, 177.778cqh); height: min(100cqh, 56.25cqw); max-width: 100%; max-height: 100%; aspect-ratio: 16 / 9; border-radius: 0; overflow: visible; background: transparent; box-shadow: none; --dsh-sd-video-feather: 18px; }
    .dsh-sd-video { position: absolute; inset: 0; z-index: 1; display: block; width: 100%; height: 100%; object-fit: contain; object-position: 50% 50%; pointer-events: none; user-select: none; background: transparent; -webkit-mask-image: linear-gradient(to right, transparent 0, black var(--dsh-sd-video-feather), black calc(100% - var(--dsh-sd-video-feather)), transparent 100%), linear-gradient(to bottom, transparent 0, black var(--dsh-sd-video-feather), black calc(100% - var(--dsh-sd-video-feather)), transparent 100%); -webkit-mask-composite: source-in; -webkit-mask-repeat: no-repeat; mask-image: linear-gradient(to right, transparent 0, black var(--dsh-sd-video-feather), black calc(100% - var(--dsh-sd-video-feather)), transparent 100%), linear-gradient(to bottom, transparent 0, black var(--dsh-sd-video-feather), black calc(100% - var(--dsh-sd-video-feather)), transparent 100%); mask-composite: intersect; mask-repeat: no-repeat; }
    @supports (width: 1cqw) { .dsh-sd-video-fit { --dsh-sd-video-feather: clamp(10px, 2.6cqmin, 24px); } }
    @supports not (width: 1cqw) { .dsh-sd-video-fit { inset: 0; margin: auto; transform: none; width: 100%; height: 100%; } }
    @keyframes dsh-sd-orb { from { transform: translate3d(0, 0, 0) scale(1); } to { transform: translate3d(5%, -4%, 0) scale(1.1); } }
    @media (prefers-reduced-motion: reduce) { .dsh-sd-video-orb { animation: none; } }
    .dsh-sd-dashboard-shell { position: relative; display: flex; align-items: stretch; width: 100%; height: 100%; min-height: 100%; flex: 1 1 auto; align-self: stretch; overflow: hidden; background: var(--dsw-alias-bg-base, Canvas); color: var(--dsw-alias-label-primary); }
    .dsh-sd-dashboard-main { position: relative; flex: 1 1 auto; display: flex; align-items: stretch; min-width: 0; min-height: 0; height: 100%; align-self: stretch; overflow: hidden; }
    .dsh-sd-cleaner { box-sizing: border-box; flex: 0 0 304px; width: 304px; height: 100%; min-width: 0; min-height: 0; max-height: 100%; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; padding: 14px 12px 16px; border-right: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1, var(--dsw-alias-bg-base, Canvas)); color: var(--dsw-alias-label-primary); }
    .dsh-sd-cleaner *, .dsh-sd-cleaner *::before, .dsh-sd-cleaner *::after { box-sizing: border-box; }
    .dsh-sd-cl-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
    .dsh-sd-cl-title { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .dsh-sd-cl-title b { font-size: 14px; font-weight: 700; line-height: 1.3; }
    .dsh-sd-cl-sub { font-size: 11px; color: var(--dsw-alias-label-secondary); line-height: 1.35; }
    .dsh-sd-cl-src { flex: 0 0 auto; padding: 1px 7px; border-radius: 999px; font-size: 10px; font-weight: 600; color: var(--dsw-alias-brand-primary); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent); border: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 30%, transparent); white-space: nowrap; }
    .dsh-sd-cl-sec { display: flex; flex-direction: column; gap: 5px; }
    .dsh-sd-cl-label { display: flex; align-items: baseline; justify-content: space-between; gap: 6px; font-size: 11.5px; font-weight: 600; color: var(--dsw-alias-label-primary); }
    .dsh-sd-cl-hint { font-size: 10px; font-weight: 400; color: var(--dsw-alias-label-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .dsh-sd-cl-row { display: flex; align-items: center; gap: 6px; }
    .dsh-sd-cl-select, .dsh-sd-cl-input { width: 100%; min-width: 0; height: 30px; padding: 0 8px; border-radius: 8px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base, Canvas); color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; outline: none; user-select: text; }
    .dsh-sd-cl-select:focus, .dsh-sd-cl-input:focus { border-color: var(--dsw-alias-brand-primary); box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-brand-primary) 18%, transparent); }
    .dsh-sd-cl-input::placeholder { color: var(--dsw-alias-label-secondary); opacity: .78; }
    .dsh-sd-cl-btn, .dsh-sd-cl-mini { flex: 0 0 auto; display: inline-flex; align-items: center; justify-content: center; height: 30px; padding: 0 10px; border-radius: 8px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base, Canvas); color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; white-space: nowrap; }
    .dsh-sd-cl-mini.is-save { color: var(--dsw-alias-brand-primary); border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 35%, transparent); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent); }
    .dsh-sd-cl-btn:hover:not(:disabled), .dsh-sd-cl-mini:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); }
    .dsh-sd-cl-btn:disabled, .dsh-sd-cl-mini:disabled { opacity: .48; cursor: not-allowed; }
    .dsh-sd-cl-checks { display: flex; flex-wrap: wrap; gap: 5px; }
    .dsh-sd-cl-check { display: inline-flex; align-items: center; gap: 5px; padding: 3px 8px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base, Canvas); font-size: 11.5px; color: var(--dsw-alias-label-secondary); cursor: pointer; }
    .dsh-sd-cl-check input { margin: 0; width: 12px; height: 12px; accent-color: var(--dsw-alias-brand-primary); }
    .dsh-sd-cl-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 8px; }
    .dsh-sd-cl-field { display: flex; flex-direction: column; gap: 3px; min-width: 0; font-size: 11px; color: var(--dsw-alias-label-secondary); }
    .dsh-sd-cl-field > span { font-weight: 600; color: var(--dsw-alias-label-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .dsh-sd-cl-field.is-wide { grid-column: 1 / -1; }
    .dsh-sd-cl-pair { display: flex; align-items: center; gap: 4px; }
    .dsh-sd-cl-pair i { font-style: normal; color: var(--dsw-alias-label-secondary); font-size: 10px; }
    .dsh-sd-cl-pill { display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px; border-radius: 999px; font-size: 10.5px; font-weight: 600; line-height: 1.4; }
    .dsh-sd-cl-pill i { width: 6px; height: 6px; border-radius: 50%; background: currentColor; flex: 0 0 auto; }
    .dsh-sd-cl-pill.is-ok { color: var(--dsw-alias-state-success-primary); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent); }
    .dsh-sd-cl-pill.is-warn { color: var(--dsw-alias-state-warn-primary); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent); }
    .dsh-sd-cl-pill.is-fail { color: var(--dsw-alias-state-error-primary); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent); }
    .dsh-sd-cl-pill.is-info { color: var(--dsw-alias-brand-primary); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent); }
    .dsh-sd-cl-sync { margin-left: auto; font-size: 10px; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
    .dsh-sd-cl-actions { display: flex; align-items: center; gap: 6px; }
    .dsh-sd-cl-actions .dsh-sd-cl-confirm { flex: 1 1 auto; min-height: 36px; border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-base, Canvas); font-size: 13px; font-weight: 700; }
    .dsh-sd-cl-actions .dsh-sd-cl-confirm:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 86%, var(--dsw-alias-label-primary)); }
    .dsh-sd-cl-note { font-size: 10px; line-height: 1.55; color: var(--dsw-alias-label-secondary); }
    .dsh-sd-cl-run { padding-top: 8px; border-top: 1px dashed var(--dsw-alias-border-l2); }
    .dsh-sd-cl-run-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 5px; }
    .dsh-sd-cl-run-grid > div { display: flex; flex-direction: column; gap: 1px; padding: 5px 7px; border-radius: 8px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base, Canvas); min-width: 0; }
    .dsh-sd-cl-run-grid span { font-size: 10px; color: var(--dsw-alias-label-secondary); }
    .dsh-sd-cl-run-grid b { font-size: 12px; font-weight: 700; font-variant-numeric: tabular-nums; }
    .dsh-sd-cl-run-grid b.is-ok { color: var(--dsw-alias-state-success-primary); }
    .dsh-sd-cl-run-grid b.is-warn { color: var(--dsw-alias-state-warn-primary); }
    .dsh-sd-cl-run-rule { font-size: 10.5px; line-height: 1.45; color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; }
    .dsh-sd-cl-trace { font-size: 10px; line-height: 1.5; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; user-select: text; }
    .dsh-sd-cl-trace .is-ok { color: var(--dsw-alias-state-success-primary); font-weight: 600; }
    .dsh-sd-cl-trace .is-bad { color: var(--dsw-alias-state-error-primary); font-weight: 600; }
    .dsh-sd-cl-empty { padding: 10px 8px; border-radius: 8px; background: var(--dsw-alias-bg-layer-2); font-size: 11px; line-height: 1.55; color: var(--dsw-alias-label-secondary); text-align: center; }
    .dsh-sd-cl-srcbox { display: flex; flex-direction: column; gap: 6px; padding: 8px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base, Canvas); }
    .dsh-sd-cl-srcbox.is-bad { border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 46%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 7%, transparent); }
    .dsh-sd-cl-srcbox.is-bound { border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 36%, transparent); }
    .dsh-sd-cl-textarea { width: 100%; min-height: 62px; max-height: 130px; padding: 6px 8px; border-radius: 8px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base, Canvas); color: var(--dsw-alias-label-primary); font: inherit; font-size: 11.5px; line-height: 1.45; resize: vertical; outline: none; user-select: text; }
    .dsh-sd-cl-textarea:focus { border-color: var(--dsw-alias-brand-primary); box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-brand-primary) 18%, transparent); }
    .dsh-sd-cl-note.is-bad { color: var(--dsw-alias-state-error-primary); }
    .dsh-sd-cl-note.is-ok { color: var(--dsw-alias-state-success-primary); }
    @media (max-width: 1024px) { .dsh-sd-cleaner { flex-basis: 272px; width: 272px; } }
    @media (max-width: 720px) {
      .dsh-sd-dashboard-shell { flex-direction: column; overflow-y: auto; }
      .dsh-sd-cleaner { flex: 0 0 auto; width: 100%; height: auto; max-height: 46vh; border-right: none; border-bottom: 1px solid var(--dsw-alias-border-l2); padding: 10px 10px 12px; }
      .dsh-sd-dashboard-main { flex: 0 0 auto; width: 100%; height: auto; aspect-ratio: 16 / 9; min-height: 200px; }
    }
    `;

    // One shared <style> element in document.head instead of an inline <style>
    // per render: the feedback + video-page stylesheet is parsed once per
    // document (0.3.5 removed the old ~46 KB in-tab dashboard stylesheet).
    // 0.3.16: hot-reloaded plugins keep the previous <style id="dsh-sd-styles">
    // in the host document; returning early left the new embedded panel DOM
    // unstyled (raw text / broken layout / missing video). Always refresh the
    // stylesheet when its content or version changed.
    const STYLES_ID = 'dsh-sd-styles';
    const STYLES_VERSION = '0.3.16';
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

    // ---------------- 0.3.5/0.3.12 immersive video tab + floating window bridge ----------------
    //
    // The DSH 「数据面板」 tab is an auto-playing, looping, muted video page
    // with no buttons. Since 0.3.10 the video is one clean layer: the clear
    // 16:9 video keeps its full size and position and only its four edges fade
    // smoothly into the panel background colour (theme-aware, no blurred
    // ambient copy, no vignette, no dark bars, no blurred blob, no double
    // frame); the layout stays locked when the bottom task panel overlays it.
    // 0.3.11 narrows that edge feather to the outermost rim only (18px default,
    // clamp(10px, 2.6cqmin, 24px)) so the clear picture stays full and natural
    // with no wide black/white/grey halo. 0.3.12 removes the old 90%/5% inset
    // budget so the 16:9 fit box fills the whole stage (100cqw / 100cqh) and
    // only the outer feather blends into the flat panel background.
    // 0.3.9: the clear foreground video stays on screen whenever the loopback
    // server reports its URL, even if the native window launch timed out or
    // reported ok:false (for example another profile's window held the old
    // session-wide mutex). The window host is now scoped per profile state
    // file, so both layers recover without degrading to the blurred fallback.
    // Opening the tab (or clicking the tab again after the floating
    // panel was closed) calls the read-only host command /scidata-floating
    // open, which starts/reuses the detached loopback server + native WebView2
    // window. The same loopback origin serves the bundled video at
    // /media/dashboard.mp4; when it is unavailable the page degrades to an
    // animated CSS backdrop. Everything stays read-only.
    const FLOATING_RESULT_PREFIX = 'SCIDATA_FLOATING_RESULT '

    function parseFloatingStatusText(text) {
      const raw = typeof text === 'string' ? text : String(text == null ? '' : text)
      let status = null
      const idx = raw.indexOf(FLOATING_RESULT_PREFIX)
      if (idx >= 0) {
        const line = raw.slice(idx + FLOATING_RESULT_PREFIX.length).split('\n')[0].trim()
        try {
          const parsed = JSON.parse(line)
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) status = parsed
        } catch (error) { /* fall through to the plain-text URL */ }
      }
      let url = status && typeof status.url === 'string' && /^http:\/\/127\.0\.0\.1:\d+\//.test(status.url) ? status.url : ''
      if (!url) {
        const match = raw.match(/http:\/\/127\.0\.0\.1:\d+\//)
        if (match) url = match[0]
      }
      return {
        ok: Boolean(status ? status.ok !== false : Boolean(url)),
        url: url,
        windowRunning: Boolean(status && status.windowRunning),
        hidden: Boolean(status && status.hidden),
        alreadyRunning: Boolean(status && status.alreadyRunning),
        message: status && typeof status.message === 'string' ? status.message : '',
      }
    }

    function dashboardVideoSource(baseUrl, fileName) {
      if (!baseUrl) return ''
      const name = fileName || 'dashboard-01.mp4'
      try { return new URL('media/' + name, baseUrl).href } catch (error) {
        return String(baseUrl).replace(/\/*$/, '/') + 'media/' + name
      }
    }

    // 0.3.13: bundled multi-clip playlist. The server also exposes the
    // authoritative list at /api/media (CORS-enabled); if that fetch is blocked
    // or unavailable the static bundled names still let every clip play and
    // switch on end. The legacy /media/dashboard.mp4 alias is kept server-side
    // for older clients.
    const DASHBOARD_VIDEO_FILES = [
      'dashboard-01.mp4',
      'dashboard-02.mp4',
      'dashboard-03.mp4',
      'dashboard-04.mp4',
      'dashboard-05.mp4',
      'dashboard-06.mp4',
      'dashboard-07.mp4',
    ]

    function dashboardVideoPlaylist(baseUrl) {
      const out = []
      for (const file of DASHBOARD_VIDEO_FILES) {
        const url = dashboardVideoSource(baseUrl, file)
        if (url && out.indexOf(url) < 0) out.push(url)
      }
      return out
    }

    function dashboardMediaListUrl(baseUrl) {
      if (!baseUrl) return ''
      try { return new URL('api/media', baseUrl).href } catch (error) {
        return String(baseUrl).replace(/\/*$/, '/') + 'api/media'
      }
    }

    function parseDashboardMediaList(payload, baseUrl) {
      if (!payload || typeof payload !== 'object' || !Array.isArray(payload.media)) return []
      let baseOrigin = ''
      try { baseOrigin = new URL(baseUrl).origin } catch (error) { baseOrigin = '' }
      const out = []
      for (const item of payload.media) {
        const raw = typeof item === 'string' ? item : (item && typeof item.url === 'string' ? item.url : '')
        if (!raw) continue
        let resolved = ''
        let parsed = null
        try { resolved = new URL(raw, baseUrl).href; parsed = new URL(resolved) } catch (error) { continue }
        if (baseOrigin && parsed.origin !== baseOrigin) continue
        if (parsed.pathname.indexOf('/media/') !== 0 || !/\.mp4$/i.test(parsed.pathname)) continue
        if (out.indexOf(resolved) < 0) out.push(resolved)
      }
      return out
    }

    // Pick a random clip that is not the current one and not in the failed set.
    // With only one candidate left, returns '' so the caller can replay it.
    function pickDashboardNextVideo(playlist, current, blocked) {
      const pool = []
      for (const url of playlist || []) {
        if (url === current) continue
        if (blocked && typeof blocked.has === 'function' && blocked.has(url)) continue
        if (pool.indexOf(url) < 0) pool.push(url)
      }
      if (pool.length === 0) return ''
      const index = Math.floor(Math.random() * pool.length)
      return pool[Math.min(pool.length - 1, Math.max(0, index))]
    }

    function dashboardApiUrl(baseUrl, path) {
      if (!baseUrl) return ''
      try { return new URL(path, baseUrl).href } catch (error) { return String(baseUrl).replace(/\/+$/, '/') + path }
    }

    function cleaningRulesEqualClient(a, b) {
      if (!a || !b) return false
      const norm = (r) => JSON.stringify({
        valueColumns: Array.isArray(r.valueColumns) ? r.valueColumns.map(String) : [],
        costColumn: typeof r.costColumn === 'string' ? r.costColumn : '',
        idColumns: Array.isArray(r.idColumns) ? r.idColumns.map(String) : [],
        fillStrategy: String(r.fillStrategy || ''),
        fillValue: Number(r.fillValue),
        outlierMethod: String(r.outlierMethod || ''),
        iqrK: Number(r.iqrK),
        madK: Number(r.madK),
        zscoreK: Number(r.zscoreK),
        percentileLow: Number(r.percentileLow),
        percentileHigh: Number(r.percentileHigh),
      })
      return norm(a) === norm(b)
    }

    function cleaningRuleTextClient(rules) {
      if (!rules) return ''
      const cols = Array.isArray(rules.valueColumns) ? rules.valueColumns.join(', ') : ''
      const fill = rules.fillStrategy === 'constant' ? 'constant=' + rules.fillValue : String(rules.fillStrategy || '')
      const method = rules.outlierMethod === 'iqr'
        ? 'IQR k=' + rules.iqrK
        : rules.outlierMethod === 'mad'
          ? 'MAD k=' + rules.madK
          : rules.outlierMethod === 'zscore'
            ? 'Z-score k=' + rules.zscoreK
            : '分位 ' + rules.percentileLow + '–' + rules.percentileHigh + '%'
      return cols + ' · 填充 ' + fill + ' · 异常 ' + method
    }

    function fmtCleanInt(value) {
      const n = Number(value)
      return Number.isFinite(n) ? Math.trunc(n).toLocaleString('en-US') : '0'
    }

    /**
     * 0.3.15: left-side cleaning-rule panel embedded in the DSH 「数据面板」 tab.
     * It shares the same loopback origin as the floating window, so both panels
     * read/write one draft + presets store and refresh from one confirmed run.
     * Nothing here triggers cleaning automatically: only the explicit
     * 「确认并清洗」 button POSTs /api/cleaning/confirm.
     */
    function EmbeddedCleaningPanel(props) {
      const baseUrl = typeof props.baseUrl === 'string' ? props.baseUrl : ''
      const clientIdRef = useRef('embed-' + Math.random().toString(36).slice(2, 10))
      const mountedRef = useRef(true)
      const draftTimerRef = useRef(null)
      const [state, setState] = useState(null)
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const [name, setName] = useState('')
      const [notice, setNotice] = useState('')
      // 0.3.16: explicit CSV source binding (current file path or pasted CSV).
      const [sourcePath, setSourcePath] = useState('')
      const [pasteOpen, setPasteOpen] = useState(false)
      const [pasteText, setPasteText] = useState('')
      const [sourceName, setSourceName] = useState('')
      const [sourceBusy, setSourceBusy] = useState(false)
      const stateRef = useRef(null)
      stateRef.current = state

      const applyState = useCallback((next) => {
        if (!mountedRef.current) return
        if (next && next.ok === true && next.draft && next.defaults) {
          setState(next)
          setError('')
        }
      }, [])

      const loadState = useCallback(() => {
        if (!baseUrl || typeof fetch !== 'function') return
        let request
        try {
          const init = { cache: 'no-store' }
          if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') init.signal = AbortSignal.timeout(4000)
          request = fetch(dashboardApiUrl(baseUrl, 'api/cleaning/state'), init)
        } catch (err) {
          setError('清洗规则服务不可用')
          return
        }
        Promise.resolve(request)
          .then((resp) => (resp && resp.ok && typeof resp.json === 'function') ? resp.json() : Promise.reject(new Error('HTTP ' + (resp && resp.status ? resp.status : 'error'))))
          .then((payload) => {
            if (!mountedRef.current) return
            if (payload && payload.ok === true && payload.draft && payload.defaults) applyState(payload)
          })
          .catch(() => {
            if (mountedRef.current) setError((prev) => prev || '清洗规则服务连接失败（不影响只读审计与视频展示）')
          })
      }, [applyState, baseUrl])

      useEffect(() => {
        mountedRef.current = true
        if (!baseUrl) return undefined
        loadState()
        let timer = null
        if (typeof window !== 'undefined' && typeof window.setInterval === 'function') {
          timer = window.setInterval(loadState, 2500)
        }
        let source = null
        if (typeof EventSource === 'function') {
          try {
            source = new EventSource(dashboardApiUrl(baseUrl, 'api/events'))
            source.addEventListener('cleaning', () => { loadState() })
            source.addEventListener('update', () => { loadState() })
          } catch (err) { source = null }
        }
        let onVisible = null
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          onVisible = () => { if (!document.hidden) loadState() }
          document.addEventListener('visibilitychange', onVisible)
        }
        return () => {
          mountedRef.current = false
          if (timer !== null) window.clearInterval(timer)
          if (draftTimerRef.current !== null) window.clearTimeout(draftTimerRef.current)
          if (source && typeof source.close === 'function') { try { source.close() } catch (err) {} }
          if (onVisible) document.removeEventListener('visibilitychange', onVisible)
        }
      }, [baseUrl, loadState])

      const postState = useCallback((path, body) => {
        if (!baseUrl || typeof fetch !== 'function') return Promise.reject(new Error('清洗规则服务不可用'))
        let pending
        try {
          pending = fetch(dashboardApiUrl(baseUrl, path), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          })
        } catch (err) { pending = Promise.reject(err) }
        return Promise.resolve(pending).then((resp) => Promise.resolve(resp && typeof resp.json === 'function' ? resp.json() : {}).then((payload) => {
          if (resp && resp.ok && payload && payload.ok === true) return payload
          const message = payload && typeof payload.error === 'string' ? payload.error : ('请求失败（HTTP ' + (resp && resp.status ? resp.status : 'error') + '）')
          if (payload && payload.state) applyState(payload.state)
          throw new Error(message)
        }))
      }, [applyState, baseUrl])

      const scheduleDraft = useCallback((rules, presetId) => {
        setState((prev) => (prev ? Object.assign({}, prev, { draft: rules, draftPresetId: presetId }) : prev))
        if (draftTimerRef.current !== null) window.clearTimeout(draftTimerRef.current)
        draftTimerRef.current = window.setTimeout(() => {
          draftTimerRef.current = null
          postState('api/cleaning/draft', { rules, presetId, clientId: clientIdRef.current })
            .then((payload) => { applyState(payload) })
            .catch((err) => { if (mountedRef.current) setError(err && err.message ? err.message : '规则同步失败') })
        }, 150)
      }, [applyState, postState])

      const changeRules = useCallback((field, value) => {
        const prev = stateRef.current
        if (!prev) return
        let nextRules = Object.assign({}, prev.draft)
        if (field === 'column') {
          const col = String(value.col || '')
          const checked = Boolean(value.checked)
          const current = Array.isArray(prev.draft.valueColumns) ? prev.draft.valueColumns.slice() : []
          const nextCols = checked ? current.concat(current.indexOf(col) >= 0 ? [] : [col]) : current.filter((c) => c !== col)
          const ordered = (Array.isArray(prev.availableColumns) ? prev.availableColumns : []).filter((c) => nextCols.indexOf(c) >= 0)
          if (ordered.length === 0) { setError('至少选择 1 个目标列'); return }
          nextRules.valueColumns = ordered
        } else if (field === 'fillStrategy') {
          nextRules.fillStrategy = value
        } else if (field === 'outlierMethod') {
          nextRules.outlierMethod = value
        } else {
          const numVal = Number(value)
          if (!Number.isFinite(numVal)) { setError('参数必须是有限数字'); return }
          nextRules[field] = numVal
        }
        setNotice('')
        scheduleDraft(nextRules, null)
      }, [scheduleDraft])

      const onPresetSelect = useCallback((presetId) => {
        if (!presetId) return
        postState('api/cleaning/presets/select', { presetId, clientId: clientIdRef.current })
          .then((payload) => { applyState(payload); setNotice('已载入规则预置（未执行清洗）') })
          .catch((err) => setError(err && err.message ? err.message : '载入规则失败'))
      }, [applyState, postState])

      const onSave = useCallback(() => {
        const prev = stateRef.current
        if (!prev) return
        const trimmed = String(name || '').trim()
        if (!trimmed) { setError('请先输入规则名称'); return }
        postState('api/cleaning/presets', { name: trimmed, rules: prev.draft, clientId: clientIdRef.current })
          .then((payload) => { applyState(payload); setName(''); setNotice('清洗规则已保存，两个面板均可复用') })
          .catch((err) => setError(err && err.message ? err.message : '保存规则失败'))
      }, [applyState, name, postState])

      const onDelete = useCallback(() => {
        const prev = stateRef.current
        if (!prev || !prev.draftPresetId || prev.draftPresetId === 'builtin-default') return
        postState('api/cleaning/presets/delete', { presetId: prev.draftPresetId })
          .then((payload) => { applyState(payload); setNotice('已删除保存的规则') })
          .catch((err) => setError(err && err.message ? err.message : '删除规则失败'))
      }, [applyState, postState])

      const onReset = useCallback(() => {
        const prev = stateRef.current
        if (!prev) return
        setNotice('')
        scheduleDraft(prev.defaults, 'builtin-default')
      }, [scheduleDraft])

      // 0.3.16: bind the panel's data source without running any cleaning.
      const bindSource = useCallback((body, okMessage) => {
        if (sourceBusy) return
        setSourceBusy(true)
        setError('')
        setNotice('')
        postState('api/cleaning/source', Object.assign({ clientId: clientIdRef.current }, body))
          .then((payload) => {
            applyState(payload)
            const rows = payload && typeof payload.rowCount === 'number' ? payload.rowCount : 0
            const cols = payload && Array.isArray(payload.availableColumns) ? payload.availableColumns.length : 0
            setNotice(okMessage + ' · ' + fmtCleanInt(rows) + ' 行 · ' + fmtCleanInt(cols) + ' 个可用数值列 · 尚未清洗')
          })
          .catch((err) => setError(err && err.message ? err.message : '数据源绑定失败'))
          .then(() => { if (mountedRef.current) setSourceBusy(false) })
      }, [applyState, postState, sourceBusy])

      const onBindPath = useCallback(() => {
        const path = String(sourcePath || '').trim()
        if (!path) { setError('请输入要绑定的 CSV 文件路径（可相对当前会话目录）'); return }
        bindSource({ kind: 'path', path }, '已绑定当前 CSV 文件')
      }, [bindSource, sourcePath])

      const onBindDefault = useCallback(() => {
        bindSource({ kind: 'default' }, '已恢复默认同源数据源')
      }, [bindSource])

      const onBindCsv = useCallback(() => {
        const text = String(pasteText || '').trim()
        if (!text) { setError('请粘贴包含表头和数据的 CSV 内容'); return }
        const trimmedName = String(sourceName || '').trim()
        bindSource({ kind: 'csv', csvText: text, name: trimmedName || undefined }, '已绑定粘贴的 CSV 内容')
      }, [bindSource, pasteText, sourceName])

      const onConfirm = useCallback(() => {
        const prev = stateRef.current
        if (!prev || busy || prev.running) return
        if (draftTimerRef.current !== null) {
          window.clearTimeout(draftTimerRef.current)
          draftTimerRef.current = null
          postState('api/cleaning/draft', { rules: prev.draft, presetId: prev.draftPresetId, clientId: clientIdRef.current }).catch(() => {})
        }
        setBusy(true)
        setError('')
        setNotice('')
        postState('api/cleaning/confirm', { rules: prev.draft, presetId: prev.draftPresetId, clientId: clientIdRef.current })
          .then((payload) => {
            if (payload && payload.state) applyState(payload.state)
            const run = payload && payload.run ? payload.run : null
            const r = run && run.results ? run.results : {}
            const gates = r.gates || {}
            setNotice('已确认清洗 · 保留 ' + fmtCleanInt(r.rowsOut) + ' 行 · 填充 ' + fmtCleanInt(r.filled) + ' · 截断 ' + fmtCleanInt(r.clipped) + ' · 门禁 ' + String(gates.overall || '—') + ' · 两侧已同步')
          })
          .catch((err) => setError(err && err.message ? err.message : '清洗失败'))
          .then(() => { if (mountedRef.current) setBusy(false) })
      }, [applyState, busy, postState])

      const lastRunIdRef = useRef('')
      useEffect(() => {
        const run = state && state.lastRun ? state.lastRun : null
        const id = run && typeof run.id === 'string' ? run.id : ''
        if (!id) return
        if (lastRunIdRef.current && lastRunIdRef.current !== id) {
          const r = run.results || {}
          const gates = r.gates || {}
          setNotice('已确认清洗 · 保留 ' + fmtCleanInt(r.rowsOut) + ' 行 · 填充 ' + fmtCleanInt(r.filled) + ' · 截断 ' + fmtCleanInt(r.clipped) + ' · 门禁 ' + String(gates.overall || '—') + ' · 两侧已同步')
        }
        lastRunIdRef.current = id
      }, [state && state.lastRun ? state.lastRun.id : ''])

      ensureStyles()
      if (!baseUrl) {
        return h('aside', { className: 'dsh-sd-cleaner', 'data-cleaning-panel': 'true', 'aria-label': '数据清洗规则面板' },
          h('div', { className: 'dsh-sd-cl-head' },
            h('div', { className: 'dsh-sd-cl-title' }, h('b', null, '数据清洗规则面板'), h('span', { className: 'dsh-sd-cl-sub' }, '只读审计 · 两侧同步 · 确认后才清洗')),
            h('span', { className: 'dsh-sd-cl-src' }, '同源 demo.yaml')
          ),
          h('div', { className: 'dsh-sd-cl-empty' }, '等待只读服务启动… 不会自动执行清洗')
        )
      }
      if (!state) {
        return h('aside', { className: 'dsh-sd-cleaner', 'data-cleaning-panel': 'true', 'aria-label': '数据清洗规则面板' },
          h('div', { className: 'dsh-sd-cl-head' },
            h('div', { className: 'dsh-sd-cl-title' }, h('b', null, '数据清洗规则面板'), h('span', { className: 'dsh-sd-cl-sub' }, '只读审计 · 两侧同步 · 确认后才清洗')),
            h('span', { className: 'dsh-sd-cl-src' }, '同源 demo.yaml')
          ),
          h('div', { className: 'dsh-sd-cl-empty' }, error || '正在读取同源清洗规则…'),
          h('button', { type: 'button', className: 'dsh-sd-cl-mini', onClick: loadState }, '重试读取')
        )
      }

      const draft = state.draft
      const cols = Array.isArray(state.availableColumns) ? state.availableColumns : []
      const presets = Array.isArray(state.presets) ? state.presets : []
      const selectedPreset = presets.find((p) => p.id === state.draftPresetId) || null
      const dirty = state.lastRun ? !cleaningRulesEqualClient(draft, state.lastRun.rules) : !cleaningRulesEqualClient(draft, state.defaults)
      const running = busy || Boolean(state.running)
      const statusTone = running ? 'warn' : error || state.error ? 'fail' : dirty ? 'warn' : state.lastRun ? 'ok' : 'info'
      const statusText = running
        ? '正在清洗 · 请稍候'
        : (error || state.error)
          ? ('清洗失败：' + (error || state.error))
          : dirty
            ? '有未确认修改 · 不会自动清洗'
            : state.lastRun
              ? '已确认 · 结果已同步两侧'
              : '默认规则 · 未确认不清洗'
      const disabled = running || !state.input || !state.input.exists || cols.length === 0
      const lastRun = state.lastRun || null
      const fillOptions = [
        ['median', '中位数填充 (median)'],
        ['mean', '均值填充 (mean)'],
        ['ffill', '前向填充 (ffill)'],
        ['bfill', '后向填充 (bfill)'],
        ['constant', '常数填充 (constant)'],
      ]
      const outlierOptions = [
        ['iqr', 'IQR 四分位截断'],
        ['mad', 'MAD 绝对中位差'],
        ['zscore', 'Z-score 标准差'],
        ['percentile', '分位数缩尾 (percentile)'],
      ]
      const methodParam = []
      if (draft.outlierMethod === 'iqr') {
        methodParam.push(h('label', { key: 'iqrK', className: 'dsh-sd-cl-field' }, h('span', null, 'IQR 系数 k'), h('input', { className: 'dsh-sd-cl-input', type: 'number', step: '0.1', min: '0.1', value: draft.iqrK, 'data-clean-field': 'iqrK', onChange: (e) => changeRules('iqrK', e.target.value) })))
      } else if (draft.outlierMethod === 'mad') {
        methodParam.push(h('label', { key: 'madK', className: 'dsh-sd-cl-field' }, h('span', null, 'MAD 系数 k'), h('input', { className: 'dsh-sd-cl-input', type: 'number', step: '0.1', min: '0.1', value: draft.madK, 'data-clean-field': 'madK', onChange: (e) => changeRules('madK', e.target.value) })))
      } else if (draft.outlierMethod === 'zscore') {
        methodParam.push(h('label', { key: 'zscoreK', className: 'dsh-sd-cl-field' }, h('span', null, 'Z-score 系数 k'), h('input', { className: 'dsh-sd-cl-input', type: 'number', step: '0.1', min: '0.1', value: draft.zscoreK, 'data-clean-field': 'zscoreK', onChange: (e) => changeRules('zscoreK', e.target.value) })))
      } else {
        methodParam.push(h('div', { key: 'percentile', className: 'dsh-sd-cl-field is-wide' },
          h('span', null, '分位数范围 (%)'),
          h('div', { className: 'dsh-sd-cl-pair' },
            h('input', { className: 'dsh-sd-cl-input', type: 'number', step: '0.5', min: '0', max: '100', value: draft.percentileLow, 'aria-label': '低分位', onChange: (e) => changeRules('percentileLow', e.target.value) }),
            h('i', null, '–'),
            h('input', { className: 'dsh-sd-cl-input', type: 'number', step: '0.5', min: '0', max: '100', value: draft.percentileHigh, 'aria-label': '高分位', onChange: (e) => changeRules('percentileHigh', e.target.value) })
          )
        ))
      }
      const lastResults = lastRun && lastRun.results ? lastRun.results : null
      const overall = lastResults && lastResults.gates ? String(lastResults.gates.overall || '—') : '—'
      const overallClass = overall.toUpperCase() === 'PASS' ? 'is-ok' : overall === '—' ? '' : 'is-warn'

      const sourceInfo = state.source || null
      const sourceBound = Boolean(sourceInfo && sourceInfo.bound)
      const sourceBad = !state.input || !state.input.exists || cols.length === 0
      const sourceHint = typeof state.sourceHint === 'string' ? state.sourceHint : ''
      const inputLabel = state.input && state.input.name ? state.input.name : ''
      return h('aside', { className: 'dsh-sd-cleaner', 'data-cleaning-panel': 'true', 'data-cleaning-sync': String(state.draftUpdatedAt || ''), 'data-cleaning-source-kind': sourceInfo ? String(sourceInfo.kind || 'default') : 'default', 'aria-label': '数据清洗规则面板' },
        h('div', { className: 'dsh-sd-cl-head' },
          h('div', { className: 'dsh-sd-cl-title' }, h('b', null, '数据清洗规则面板'), h('span', { className: 'dsh-sd-cl-sub' }, '只读审计 · 两侧同步 · 确认后才清洗')),
          h('span', { className: 'dsh-sd-cl-src', title: String(state.defaultsSource || '') }, sourceBound ? '已绑定 CSV' : '同源 demo.yaml')
        ),
        h('section', { className: 'dsh-sd-cl-sec' },
          h('div', { className: 'dsh-sd-cl-label' }, h('span', null, '数据源'), h('span', { className: 'dsh-sd-cl-hint' }, state.input && state.input.exists ? (inputLabel + ' · ' + fmtCleanInt(state.rowCount) + ' 行') : '未找到数据文件')),
          h('div', { className: 'dsh-sd-cl-srcbox' + (sourceBad ? ' is-bad' : sourceBound ? ' is-bound' : ''), 'data-cleaning-source': 'true' },
            h('div', { className: 'dsh-sd-cl-row' },
              h('input', { className: 'dsh-sd-cl-input', type: 'text', placeholder: '绑定当前 CSV 路径（相对会话目录或绝对路径）', value: sourcePath, 'data-clean-source-path': 'true', 'aria-label': '绑定当前 CSV 路径', onChange: (e) => setSourcePath(e.target.value) }),
              h('button', { type: 'button', className: 'dsh-sd-cl-mini', 'data-clean-source-bind': 'path', disabled: sourceBusy || running, onClick: onBindPath }, sourceBusy ? '绑定中…' : '绑定')
            ),
            h('div', { className: 'dsh-sd-cl-row' },
              h('button', { type: 'button', className: 'dsh-sd-cl-mini', 'data-clean-source-toggle': 'true', disabled: sourceBusy || running, onClick: () => setPasteOpen((v) => !v) }, pasteOpen ? '收起粘贴 CSV' : '粘贴 CSV 内容'),
              sourceBound ? h('button', { type: 'button', className: 'dsh-sd-cl-mini', 'data-clean-source-reset': 'true', disabled: sourceBusy || running, onClick: onBindDefault }, '恢复默认源') : null
            ),
            pasteOpen ? h('div', { className: 'dsh-sd-cl-sec', 'data-clean-source-paste': 'true' },
              h('input', { className: 'dsh-sd-cl-input', type: 'text', maxLength: 60, placeholder: '来源名称（可选，如 pasted.csv）', value: sourceName, 'aria-label': '粘贴 CSV 来源名称', onChange: (e) => setSourceName(e.target.value) }),
              h('textarea', { className: 'dsh-sd-cl-textarea', placeholder: '粘贴 CSV 文本（首行为表头，至少 1 行数据）…', value: pasteText, 'aria-label': '粘贴 CSV 内容', onChange: (e) => setPasteText(e.target.value) }),
              h('button', { type: 'button', className: 'dsh-sd-cl-mini is-save', 'data-clean-source-bind': 'csv', disabled: sourceBusy || running, onClick: onBindCsv }, sourceBusy ? '绑定中…' : '绑定粘贴数据')
            ) : null,
            sourceHint ? h('div', { className: 'dsh-sd-cl-note' + (sourceBad ? ' is-bad' : sourceBound ? ' is-ok' : ''), 'data-clean-source-hint': 'true' }, sourceHint) : null
          )
        ),
        h('section', { className: 'dsh-sd-cl-sec' },
          h('div', { className: 'dsh-sd-cl-label' }, h('span', null, '规则预置'), h('span', { className: 'dsh-sd-cl-hint' }, '内置默认与对话调用同源')),
          h('div', { className: 'dsh-sd-cl-row' },
            h('select', { className: 'dsh-sd-cl-select', 'aria-label': '选择清洗规则预置', value: state.draftPresetId || '', onChange: (e) => onPresetSelect(e.target.value) },
              h('option', { value: '' }, state.draftPresetId ? '手动调整（未保存）' : '自定义（未保存）'),
              presets.map((preset) => h('option', { key: preset.id, value: preset.id }, preset.name + (preset.builtin ? '' : ' · 已保存')))
            ),
            h('button', { type: 'button', className: 'dsh-sd-cl-mini', disabled: !selectedPreset || selectedPreset.builtin || running, onClick: onDelete }, '删除')
          ),
          h('div', { className: 'dsh-sd-cl-row' },
            h('input', { className: 'dsh-sd-cl-input', type: 'text', maxLength: 40, placeholder: '命名并保存当前规则…', value: name, 'aria-label': '清洗规则名称', onChange: (e) => setName(e.target.value) }),
            h('button', { type: 'button', className: 'dsh-sd-cl-mini is-save', disabled: running, onClick: onSave }, '保存规则')
          )
        ),
        h('section', { className: 'dsh-sd-cl-sec' },
          h('div', { className: 'dsh-sd-cl-label' }, h('span', null, '目标列'), h('span', { className: 'dsh-sd-cl-hint' }, '数值列 · 至少 1 个' + (state.input && state.input.name ? ' · ' + state.input.name : ''))),
          h('div', { className: 'dsh-sd-cl-checks' },
            cols.length > 0 ? cols.map((col) => h('label', { key: col, className: 'dsh-sd-cl-check' },
              h('input', { type: 'checkbox', value: col, checked: Array.isArray(draft.valueColumns) && draft.valueColumns.indexOf(col) >= 0, onChange: (e) => changeRules('column', { col, checked: e.target.checked }) }),
              h('span', null, col)
            )) : h('div', { className: 'dsh-sd-cl-empty', 'data-clean-no-columns': 'true' }, sourceHint || '未发现可用数值列，请在「数据源」绑定 CSV 文件')
          )
        ),
        h('section', { className: 'dsh-sd-cl-sec dsh-sd-cl-grid' },
          h('label', { className: 'dsh-sd-cl-field' }, h('span', null, '缺失值填充策略'),
            h('select', { className: 'dsh-sd-cl-select', 'data-clean-field': 'fillStrategy', value: draft.fillStrategy, onChange: (e) => changeRules('fillStrategy', e.target.value) },
              fillOptions.map(([value, label]) => h('option', { key: value, value }, label))
            )
          ),
          h('label', { className: 'dsh-sd-cl-field' }, h('span', null, '常数填充值（constant 生效）'),
            h('input', { className: 'dsh-sd-cl-input', type: 'number', step: 'any', value: draft.fillValue, 'data-clean-field': 'fillValue', onChange: (e) => changeRules('fillValue', e.target.value) })
          ),
          h('label', { className: 'dsh-sd-cl-field is-wide' }, h('span', null, '异常值处理方法'),
            h('select', { className: 'dsh-sd-cl-select', 'data-clean-field': 'outlierMethod', value: draft.outlierMethod, onChange: (e) => changeRules('outlierMethod', e.target.value) },
              outlierOptions.map(([value, label]) => h('option', { key: value, value }, label))
            )
          ),
          methodParam
        ),
        h('div', { className: 'dsh-sd-cl-row' },
          h('span', { className: 'dsh-sd-cl-pill is-' + statusTone, 'data-cleaning-status': statusTone }, h('i'), statusText),
          h('span', { className: 'dsh-sd-cl-sync' }, dirty ? '未确认 · 结果未刷新' : '两侧面板规则同步')
        ),
        h('div', { className: 'dsh-sd-cl-actions' },
          h('button', { type: 'button', className: 'dsh-sd-cl-btn', disabled: running, onClick: onReset }, '恢复默认'),
          h('button', { type: 'button', className: 'dsh-sd-cl-btn dsh-sd-cl-confirm', 'data-cleaning-confirm': 'true', disabled, title: '只有点击确认后才触发 Python 核心 1.0.4 清洗并刷新两侧面板', onClick: onConfirm }, running ? '正在清洗…' : '确认并清洗')
        ),
        h('div', { className: 'dsh-sd-cl-note' }, '不点「确认」不会自动清洗；原始文件与配置只读不改；结果写入独立派生目录并留痕可追溯。Python 核心 1.0.4。'),
        h('section', { className: 'dsh-sd-cl-sec dsh-sd-cl-run' },
          h('div', { className: 'dsh-sd-cl-label' }, h('span', null, '最近一次确认结果'), h('span', { className: 'dsh-sd-cl-hint' }, state.input && state.input.exists ? ('输入 ' + fmtCleanInt(state.rowCount) + ' 行 · ' + String(state.defaultsConfig || 'configs/demo.yaml')) : '数据不可用')),
          lastRun && lastResults ? h('div', { 'data-cleaning-last-run': lastRun.id },
            h('div', { className: 'dsh-sd-cl-run-grid' },
              h('div', null, h('span', null, '保留行'), h('b', null, fmtCleanInt(lastResults.rowsOut) + ' / ' + fmtCleanInt(lastResults.rowsIn))),
              h('div', null, h('span', null, '填充缺失'), h('b', null, fmtCleanInt(lastResults.filled))),
              h('div', null, h('span', null, '异常截断'), h('b', null, fmtCleanInt(lastResults.clipped))),
              h('div', null, h('span', null, '质量门禁'), h('b', { className: overallClass }, overall))
            ),
            h('div', { className: 'dsh-sd-cl-run-rule' }, cleaningRuleTextClient(lastRun.rules)),
            h('div', { className: 'dsh-sd-cl-trace' },
              h('span', { className: lastRun.input && lastRun.input.unchanged ? 'is-ok' : 'is-bad' }, lastRun.input && lastRun.input.unchanged ? '原始文件未改动 · SHA 前后一致' : '警告：原始文件哈希变化'),
              h('br'),
              'run ' + lastRun.id + ' · ' + String(lastRun.createdAt || '') + ' · 可追溯',
              h('br'),
              String(lastRun.artifacts && lastRun.artifacts.dir ? lastRun.artifacts.dir : '')
            )
          ) : h('div', { className: 'dsh-sd-cl-empty' }, '尚未确认清洗 · 当前展示原始只读审计结果；调整规则后点击「确认并清洗」才会生成派生结果')
        ),
        notice ? h('div', { className: 'dsh-sd-cl-trace', 'data-cleaning-notice': 'true' }, h('span', { className: 'is-ok' }, notice)) : null
      )
    }

    function DashboardVideoView(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => zh[key] || key
      const sessionId = typeof props.sessionId === 'string' && props.sessionId ? props.sessionId : null
      const openFloating = typeof props.openFloating === 'function' ? props.openFloating : null
      const [videoSrc, setVideoSrc] = useState('')
      const [videoState, setVideoState] = useState('loading')
      const [playlistCount, setPlaylistCount] = useState(0)
      const [baseUrl, setBaseUrl] = useState('')
      const pageRef = useRef(null)
      const videoRef = useRef(null)
      const mountedRef = useRef(false)
      const inFlightRef = useRef(false)
      const seqRef = useRef(0)
      const lastOpenAtRef = useRef(0)
      const sessionRef = useRef(sessionId)
      const openRef = useRef(openFloating)
      const playlistRef = useRef([])
      const baseUrlRef = useRef('')
      const mediaSeqRef = useRef(0)
      const failedRef = useRef(new Set())
      const currentSrcRef = useRef('')
      const loadedSrcRef = useRef('')
      useEffect(() => {
        sessionRef.current = sessionId
        openRef.current = openFloating
      }, [sessionId, openFloating])
      useEffect(() => {
        currentSrcRef.current = videoSrc
      }, [videoSrc])

      const enterFallback = useCallback(() => {
        mediaSeqRef.current += 1
        baseUrlRef.current = ''
        playlistRef.current = []
        failedRef.current = new Set()
        setPlaylistCount(0)
        setVideoSrc('')
        setVideoState('fallback')
        setBaseUrl('')
      }, [])

      const requestOpen = useCallback((reason) => {
        const open = openRef.current
        const sid = sessionRef.current
        if (!open || !sid) return
        if (inFlightRef.current) return
        const now = (typeof Date !== 'undefined' && Date.now) ? Date.now() : 0
        const forced = reason === 'mount' || reason === 'session'
        if (!forced && now - lastOpenAtRef.current < 650) return
        inFlightRef.current = true
        lastOpenAtRef.current = now
        const seq = ++seqRef.current
        let pending
        try { pending = Promise.resolve(open(sid)) } catch (error) { pending = Promise.reject(error) }
        pending.then((result) => {
          if (!mountedRef.current || seq !== seqRef.current) return
          const status = parseFloatingStatusText(result && result.text)
          // 0.3.9: the detached loopback URL is enough to paint the clear
          // foreground video. Do not drop to the blurred CSS fallback just
          // because the native window state was not confirmed (ok:false):
          // the host still reports its server URL, and the window can be
          // restored on the next tab click without blanking this page.
          if (status.url) {
            const base = status.url
            const baseChanged = baseUrlRef.current !== base
            const staticPlaylist = dashboardVideoPlaylist(base)
            const first = staticPlaylist[0] || dashboardVideoSource(base)
            setBaseUrl(base)
            if (baseChanged || !currentSrcRef.current) {
              baseUrlRef.current = base
              failedRef.current = new Set()
              playlistRef.current = staticPlaylist.length ? staticPlaylist : [first]
              setPlaylistCount(staticPlaylist.length || 1)
              setVideoSrc(first)
              setVideoState('loading')
            }
            // Refresh the authoritative playlist from the loopback server. If
            // this fetch is blocked (CSP/offline), the static bundled list above
            // still drives multi-clip playback and random switching.
            const mediaSeq = ++mediaSeqRef.current
            if (typeof fetch === 'function') {
              try {
                const init = { cache: 'no-store' }
                if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') init.signal = AbortSignal.timeout(2500)
                Promise.resolve()
                  .then(() => fetch(dashboardMediaListUrl(base), init))
                  .then((resp) => (resp && resp.ok && typeof resp.json === 'function') ? resp.json() : null)
                  .then((payload) => {
                    if (!mountedRef.current || mediaSeq !== mediaSeqRef.current) return
                    const urls = parseDashboardMediaList(payload, base)
                    if (urls.length > 0) {
                      playlistRef.current = urls
                      setPlaylistCount(urls.length)
                    }
                  })
                  .catch(() => {})
              } catch (error) { /* fetch blocked; static playlist remains */ }
            }
          } else {
            enterFallback()
          }
          lastOpenAtRef.current = (typeof Date !== 'undefined' && Date.now) ? Date.now() : 0
        }).catch(() => {
          if (!mountedRef.current || seq !== seqRef.current) return
          enterFallback()
        }).then(() => {
          inFlightRef.current = false
        })
      }, [enterFallback])

      // Opening the tab mounts this view: start/restore the system floating window.
      useEffect(() => {
        mountedRef.current = true
        inFlightRef.current = false
        requestOpen('mount')
        return () => {
          mountedRef.current = false
          seqRef.current += 1
          mediaSeqRef.current += 1
          inFlightRef.current = false
        }
      }, [requestOpen, sessionId])

      // Clicking the already-active 「数据面板」 tab does not remount the view,
      // so observe tab activation clicks in the capture phase and ask the host
      // to open (or restore from tray) the floating window again.
      useEffect(() => {
        if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return undefined
        const labels = [t('dashboardEntry'), '数据面板', 'Dashboard']
        const onTabActivate = (event) => {
          const target = event && event.target
          if (!target || typeof target.closest !== 'function') return
          const tab = target.closest('[data-conversation-tabs] [role="tab"]') || target.closest('[role="tab"]')
          if (!tab) return
          const nested = target.closest('button, a')
          if (nested && nested !== tab) return
          const label = String(tab.textContent || '').trim()
          if (labels.indexOf(label) < 0) return
          requestOpen('tab-click')
        }
        document.addEventListener('pointerdown', onTabActivate, true)
        document.addEventListener('click', onTabActivate, true)
        return () => {
          document.removeEventListener('pointerdown', onTabActivate, true)
          document.removeEventListener('click', onTabActivate, true)
        }
      }, [requestOpen, t])

      // Keep the video page at its normal size and position even when the DSH
      // bottom task panel / composer expands over it. The page is pinned to the
      // view area measured at mount; only viewport resizes or horizontal/vertical
      // layout changes (window resize, sidebar collapse) recompute the lock, while
      // height-only changes caused by the task panel growing are ignored so the
      // panel simply overlays the still-intact video.
      useEffect(() => {
        const page = pageRef.current
        if (!page || typeof window === 'undefined' || typeof document === 'undefined') return undefined
        let anchor = page.parentElement
        while (anchor && (getComputedStyle(anchor).display === 'contents' || anchor.getBoundingClientRect().width === 0)) {
          anchor = anchor.parentElement
        }
        if (!anchor) return undefined
        let locked = null
        const read = () => anchor.getBoundingClientRect()
        const apply = (force) => {
          const rect = read()
          if (rect.width <= 0 || rect.height <= 0) return
          const next = { left: Math.round(rect.left), top: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
          if (!force && locked && next.left === locked.left && next.top === locked.top && next.width === locked.width) {
            return
          }
          locked = next
          page.style.position = 'fixed'
          page.style.left = next.left + 'px'
          page.style.top = next.top + 'px'
          page.style.width = next.width + 'px'
          page.style.height = next.height + 'px'
          page.style.minHeight = '0px'
          page.style.boxSizing = 'border-box'
          page.style.zIndex = '0'
          page.setAttribute('data-layout-lock', next.width + 'x' + next.height)
        }
        apply(true)
        const onWindowResize = () => { apply(true) }
        window.addEventListener('resize', onWindowResize)
        let observer = null
        if (typeof ResizeObserver === 'function') {
          observer = new ResizeObserver(() => { apply(false) })
          observer.observe(anchor)
        }
        return () => {
          window.removeEventListener('resize', onWindowResize)
          if (observer) observer.disconnect()
        }
      }, [])

      // 0.3.13: when videoSrc changes after the initial mount (ended → random next
// clip, or an error → next playable clip), reload and start the new source
// immediately. No CSS fade/transition is applied, so the swap is instant.
      useEffect(() => {
        const video = videoRef.current
        if (!video || !videoSrc) {
          loadedSrcRef.current = ''
          return
        }
        const previous = loadedSrcRef.current
        loadedSrcRef.current = videoSrc
        if (previous === '' || previous === videoSrc) return
        try {
          if (typeof video.load === 'function') video.load()
          if (typeof video.play === 'function') {
            const played = video.play()
            if (played && typeof played.catch === 'function') played.catch(() => {})
          }
        } catch (error) { /* media API unavailable */ }
      }, [videoSrc])

      // Lightweight playback lifecycle: pause decoding while the DSH window or
      // tab is hidden; resume only when visible again.
      useEffect(() => {
        if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return undefined
        const syncPlayback = () => {
          const video = videoRef.current
          if (!video) return
          try {
            if (document.hidden) {
              if (typeof video.pause === 'function') video.pause()
            } else if (videoSrc && typeof video.play === 'function') {
              const played = video.play()
              if (played && typeof played.catch === 'function') played.catch(() => {})
            }
          } catch (error) { /* media API unavailable */ }
        }
        document.addEventListener('visibilitychange', syncPlayback)
        return () => document.removeEventListener('visibilitychange', syncPlayback)
      }, [videoSrc])

      const handlePlaying = useCallback(() => { setVideoState('playing') }, [])
      const handleEnded = useCallback(() => {
        const video = videoRef.current
        const current = currentSrcRef.current
        const failed = failedRef.current
        const alive = (playlistRef.current || []).filter((url) => !failed.has(url))
        if (alive.length === 0) {
          enterFallback()
          return
        }
        const next = pickDashboardNextVideo(alive, current, null)
        if (!next) {
          // Single surviving clip: restart it from the beginning.
          try {
            if (video) {
              video.currentTime = 0
              if (typeof video.play === 'function') {
                const played = video.play()
                if (played && typeof played.catch === 'function') played.catch(() => {})
              }
            }
          } catch (error) { /* media API unavailable */ }
          return
        }
        setVideoSrc(next)
        setVideoState('loading')
      }, [enterFallback])
      const handleError = useCallback(() => {
        const current = currentSrcRef.current
        const failed = failedRef.current
        if (current) failed.add(current)
        const next = pickDashboardNextVideo(playlistRef.current || [], current, failed)
        if (next) {
          setVideoSrc(next)
          setVideoState('loading')
          return
        }
        enterFallback()
      }, [enterFallback])
      const handleContextMenu = useCallback((event) => {
        if (event && typeof event.preventDefault === 'function') event.preventDefault()
      }, [])

      const stateText = t(videoState === 'playing' ? 'dashboardVideoStatusReady' : 'dashboardVideoStatusFallback')
      return h('div', {
        className: 'dsh-sd-dashboard-shell',
        'data-cleaning-service': baseUrl ? 'ready' : 'pending',
      },
        ensureStyles(),
        h(EmbeddedCleaningPanel, { baseUrl }),
        h('div', { className: 'dsh-sd-dashboard-main' },
          h('div', {
            ref: pageRef,
            className: 'dsh-sd-video-page',
            role: 'region',
            'aria-label': t('dashboardVideoLabel') || t('dashboardEntry'),
            'data-video-state': videoState,
            'data-video-src': videoSrc ? 'ready' : 'none',
            'data-video-count': String(videoSrc ? (playlistCount || 1) : 0),
            'data-video-status': stateText,
          },
            // 0.3.10: the animated fallback backdrop is ONLY for the missing-media
            // state. While a real video is available the page is a single clean
            // layer over the flat panel background so the feathered edges blend
            // into the panel color (no second layer / grid / glow behind it).
            videoSrc ? null : h('div', { className: 'dsh-sd-video-fallback', 'aria-hidden': 'true' },
              h('span', { className: 'dsh-sd-video-orb is-a' }),
              h('span', { className: 'dsh-sd-video-orb is-b' }),
              h('span', { className: 'dsh-sd-video-orb is-c' }),
              h('span', { className: 'dsh-sd-video-grid' })
            ),
            videoSrc ? h('div', { className: 'dsh-sd-video-stage' },
              h('div', { className: 'dsh-sd-video-fit' },
                h('video', {
                  ref: videoRef,
                  className: 'dsh-sd-video',
                  src: videoSrc,
                  autoPlay: true,
                  muted: true,
                  playsInline: true,
                  preload: 'auto',
                  disablePictureInPicture: true,
                  controls: false,
                  tabIndex: -1,
                  'aria-hidden': 'true',
                  onPlaying: handlePlaying,
                  onEnded: handleEnded,
                  onError: handleError,
                  onContextMenu: handleContextMenu,
                })
              )
            ) : null
          )
        )
      )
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
        }, DashboardVideoView));
      },
    };
  },
});
