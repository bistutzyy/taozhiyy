import clsx from "clsx";
import { useEffect, useState } from "react";
import { FiCornerUpLeft, FiSend } from "react-icons/fi";
import { Link } from "react-router-dom";

import { asList } from "../lib/asList";
import { authMe } from "../services/authApi";
import {
  fetchGuestbookMessages,
  postGuestbookMessage,
  postGuestbookReply,
} from "../services/guestbookMessagesApi";
import EmojiPicker from "./EmojiPicker";
import { appendEmojiToText } from "./emojiInput.js";
import { buildFriendsApplicationPayload } from "./friendsApplicationContactForm";
import "./friends-comments.css";
import {
  appendReplyToFriendsThreads,
  findFriendsThreadRootId,
  flattenThreadReplies,
  normalizeFriendsThreads,
} from "./friendsApplicationThreads";

const FRIENDS_CHANNEL = "friends";
const FRIENDS_POSTING_DISABLED = true;
const FRIENDS_POSTING_CLOSED_MESSAGE = "友链留言暂时关闭，已暂停提交。";
const FRIENDS_COMMENT_FETCH_SIZE = 50;
const FRIENDS_COMMENT_PAGE = 6;
const FRIEND_COMMENT_MAX_LENGTH = 500;
const FRIEND_REPLY_MAX_LENGTH = 300;

const FRIEND_COMMENT_PLACEHOLDER =
  "写下你的留言、站点介绍，或者想对桃之夭夭说的话...";

const FRIEND_COMMENT_TONES = [
  "friends-comment-card--blue",
  "friends-comment-card--violet",
  "friends-comment-card--mint",
  "friends-comment-card--rose",
  "friends-comment-card--gold",
];

const commentToneClass = (index) =>
  FRIEND_COMMENT_TONES[index % FRIEND_COMMENT_TONES.length];

const nameFromUser = (user) => {
  const displayName = user?.displayName?.trim();
  if (displayName) return displayName;
  return user?.email ? user.email.split("@")[0].slice(0, 12) : "";
};

const roleLabel = (item) => {
  if (item.isAdminUser) return "站长";
  if (item.isLoginUser) return "已登录";
  return "访客";
};

const avatarInitial = (name = "") => {
  const trimmed = name.trim();
  return trimmed ? trimmed.slice(0, 1).toUpperCase() : "友";
};

const formatTime = (value) => {
  if (!value) return "";
  try {
    return new Date(value).toLocaleString("zh-CN", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return value;
  }
};

const expandedStateForFriendsThreads = (items = []) =>
  Object.fromEntries(
    items.map((item) => [item.id, (item.replyCount || 0) > 0]),
  );

const visibleFriendsEntries = (items = [], steps = 1) =>
  items.slice(0, Math.max(steps, 1) * FRIENDS_COMMENT_PAGE);

const CommentAvatar = ({ item, name, compact = false }) => {
  const avatar = item?.avatar;
  const label = name || item?.nickname || "友链伙伴";

  return (
    <div
      className={clsx(
        "friends-comment-avatar",
        compact && "friends-comment-avatar--reply",
      )}
    >
      {avatar ? (
        <img
          src={avatar}
          alt={label}
          className="friends-comment-avatar__image"
        />
      ) : (
        <div className="friends-comment-avatar__fallback">
          {avatarInitial(label)}
        </div>
      )}
    </div>
  );
};

const FriendsApplicationBoard = () => {
  const [user, setUser] = useState(null);
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [visibleSteps, setVisibleSteps] = useState(1);
  const [commentTotal, setCommentTotal] = useState(0);
  const [nickname, setNickname] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [content, setContent] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [replyDrafts, setReplyDrafts] = useState({});
  const [replyTargetId, setReplyTargetId] = useState(null);
  const [expandedThreads, setExpandedThreads] = useState({});
  const [replySubmittingId, setReplySubmittingId] = useState(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    authMe().then(({ data }) => {
      if (data?.loggedIn && data.user) {
        setUser(data.user);
      }
    });
  }, []);

  useEffect(() => {
    const onProfileUpdated = (event) => {
      if (event.detail?.user) setUser(event.detail.user);
    };
    window.addEventListener("blog-auth-profile-updated", onProfileUpdated);
    return () => {
      window.removeEventListener("blog-auth-profile-updated", onProfileUpdated);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    const loadEntries = async () => {
      setLoading(true);
      const collected = [];
      let page = 1;
      let total = 0;
      let failed = false;

      while (page <= 20) {
        const { ok, data } = await fetchGuestbookMessages(
          page,
          FRIENDS_COMMENT_FETCH_SIZE,
          {
            channel: FRIENDS_CHANNEL,
          },
        );
        if (cancelled) return;
        if (!ok) {
          failed = true;
          break;
        }
        const batch = normalizeFriendsThreads(asList(data));
        total = Number(data?.total) || collected.length + batch.length;
        const existingIds = new Set(collected.map((item) => item.id));
        collected.push(...batch.filter((item) => !existingIds.has(item.id)));
        if (batch.length === 0 || collected.length >= total) break;
        page += 1;
      }

      if (cancelled) return;
      if (failed && collected.length === 0) {
        setEntries([]);
        setCommentTotal(0);
        setLoading(false);
        return;
      }
      setEntries(collected);
      setCommentTotal(total || collected.length);
      setExpandedThreads(expandedStateForFriendsThreads(collected));
      setLoading(false);
    };

    loadEntries();

    return () => {
      cancelled = true;
    };
  }, []);

  const visibleEntries = visibleFriendsEntries(entries, visibleSteps);
  const hasHiddenComments = visibleEntries.length < entries.length;

  const onSubmit = async (event) => {
    event.preventDefault();
    if (FRIENDS_POSTING_DISABLED) {
      setError(FRIENDS_POSTING_CLOSED_MESSAGE);
      return;
    }
    const draft = buildFriendsApplicationPayload({
      user,
      nickname,
      contactEmail,
      content,
    });

    if (!draft.ok) {
      setError(draft.error);
      return;
    }

    setSubmitting(true);
    setNotice("");
    setError("");

    const { ok, data } = await postGuestbookMessage(draft.payload, {
      channel: FRIENDS_CHANNEL,
    });

    setSubmitting(false);

    if (!ok) {
      if (data.error === "RATE_LIMITED") {
        setError(data.message || "提交太频繁啦，稍后再来试试。");
      } else if (data.message) {
        setError(data.message);
      } else {
        setError("留言没有提交成功，请稍后再试。");
      }
      return;
    }

    setContent("");
    setNickname("");
    setContactEmail("");
    setNotice("留言已经提交成功。");
    if (data.item) {
      setCommentTotal((prev) => prev + 1);
      setExpandedThreads((prev) => ({ ...prev, [data.item.id]: false }));
      setEntries((prev) => [
        { ...data.item, replies: [], replyCount: 0 },
        ...prev,
      ]);
    }
  };

  const onReplySubmit = async (parentId) => {
    if (FRIENDS_POSTING_DISABLED) {
      setError(FRIENDS_POSTING_CLOSED_MESSAGE);
      return;
    }
    if (!user) {
      setError("请先登录后再回复这条留言。");
      return;
    }

    const nextContent = (replyDrafts[parentId] || "").trim();
    if (!nextContent) return;

    setReplySubmittingId(parentId);
    setNotice("");
    setError("");

    const { ok, data } = await postGuestbookReply(parentId, nextContent, {
      channel: FRIENDS_CHANNEL,
    });

    setReplySubmittingId(null);

    if (!ok) {
      setError(data.message || "回复没有提交成功，请稍后再试。");
      return;
    }

    const rootId = findFriendsThreadRootId(entries, parentId) || parentId;
    setEntries((prev) =>
      appendReplyToFriendsThreads(prev, parentId, data.item),
    );
    setExpandedThreads((prev) => ({ ...prev, [rootId]: true }));
    setReplyDrafts((prev) => ({ ...prev, [parentId]: "" }));
    setReplyTargetId(null);
    setNotice("回复已经贴在这条留言下面啦。");
  };

  const onPickCommentEmoji = (emoji) => {
    setContent((current) =>
      appendEmojiToText(current, emoji, FRIEND_COMMENT_MAX_LENGTH),
    );
  };

  const onPickReplyEmoji = (targetId, emoji) => {
    setReplyDrafts((prev) => ({
      ...prev,
      [targetId]: appendEmojiToText(
        prev[targetId] || "",
        emoji,
        FRIEND_REPLY_MAX_LENGTH,
      ),
    }));
  };

  const displayName = nameFromUser(user);

  return (
    <section id="friends-guestbook" className="relative mx-auto max-w-5xl">
      <div className="border-b border-[#E7D8C7]/80 pb-5">
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.3em] text-[#74C0FC]">
              Comment Style
            </p>
            <h2 className="mt-3 text-3xl font-semibold tracking-[-0.03em] text-[#2B2B2B]">
              留言
            </h2>
          </div>
          <p className="text-sm font-semibold text-[#7B5C61]">
            {commentTotal || visibleEntries.length} 条留言
          </p>
        </div>
        <p className="mt-3 max-w-2xl text-sm leading-7 text-[#6B7280]">
          友链留言必须留下昵称和邮箱，邮箱仅用于回复通知，不会公开显示。想随便聊，可以前往
          <Link
            to="/guestbook"
            className="font-semibold text-[#4D8FC6] hover:text-[#FF8FAB]"
          >
            留言区
          </Link>
          。
        </p>
      </div>

      <form onSubmit={onSubmit} className="relative z-20 mx-auto mt-6 max-w-[920px]">
        <div>
          <div className="friends-comment-form-panel min-w-0 flex-1 rounded-[22px] border border-[#D8E9F8] bg-[linear-gradient(135deg,rgba(255,255,255,0.86),rgba(241,248,255,0.72))] p-4 shadow-[0_16px_36px_rgba(95,75,82,0.08)] backdrop-blur md:p-5">
            <div className="mb-4">
              <div className="friends-comment-form-note mb-3 flex flex-col gap-3 rounded-[16px] border border-dashed border-[#D8E9F8] bg-white/65 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm leading-7 text-[#6B7280]">
                  {FRIENDS_POSTING_DISABLED
                    ? FRIENDS_POSTING_CLOSED_MESSAGE
                    : user
                      ? `当前以 ${displayName} 身份登录，友链留言仍需要填写公开昵称和私密邮箱。`
                      : "不用登录账号也可以发友链，但必须填写公开昵称和邮箱；邮箱只用于收到回复通知。"}
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-bold text-[#7B5C61]">
                    昵称 <span className="text-[#FF6B6B]">*</span>
                  </span>
                  <input
                    value={nickname}
                    onChange={(event) => setNickname(event.target.value)}
                    maxLength={12}
                    required
                    disabled={FRIENDS_POSTING_DISABLED || submitting}
                    placeholder="怎么称呼你"
                    className="min-h-[42px] w-full rounded-[16px] border border-[#CFE6F7] bg-white/60 px-4 py-2.5 text-sm text-[#2B2B2B] outline-none transition placeholder:text-[#9AA4B2] focus:border-[#74C0FC] focus:bg-white/80 disabled:cursor-not-allowed disabled:opacity-70"
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-xs font-bold text-[#7B5C61]">
                    邮箱 <span className="text-[#FF6B6B]">*</span>
                  </span>
                  <input
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    value={contactEmail}
                    onChange={(event) => setContactEmail(event.target.value)}
                    maxLength={120}
                    required
                    disabled={FRIENDS_POSTING_DISABLED || submitting}
                    placeholder="you@example.com"
                    className="min-h-[42px] w-full rounded-[16px] border border-[#CFE6F7] bg-white/60 px-4 py-2.5 text-sm text-[#2B2B2B] outline-none transition placeholder:text-[#9AA4B2] focus:border-[#74C0FC] focus:bg-white/80 disabled:cursor-not-allowed disabled:opacity-70"
                  />
                </label>
              </div>
            </div>

            <textarea
              value={content}
              onChange={(event) => setContent(event.target.value)}
              maxLength={FRIEND_COMMENT_MAX_LENGTH}
              rows={4}
              required
              disabled={FRIENDS_POSTING_DISABLED || submitting}
              placeholder={
                FRIENDS_POSTING_DISABLED
                  ? FRIENDS_POSTING_CLOSED_MESSAGE
                  : FRIEND_COMMENT_PLACEHOLDER
              }
              className="min-h-[116px] w-full resize-y rounded-[18px] border border-[#CFE6F7] bg-white/58 px-4 py-3 text-base leading-relaxed text-[#2B2B2B] outline-none transition placeholder:text-[#9AA4B2] focus:border-[#74C0FC] focus:bg-white/78 disabled:cursor-not-allowed disabled:opacity-70"
            />

            <div className="friends-comment-compose-footer mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-[#8A7C74]">
                {content.length}/{FRIEND_COMMENT_MAX_LENGTH}
              </p>
              <div className="friends-comment-editor-toolbar flex flex-wrap items-center gap-3">
                <div className="friends-comment-emoji">
                  <EmojiPicker
                    disabled={FRIENDS_POSTING_DISABLED || submitting}
                    onPick={onPickCommentEmoji}
                  />
                </div>
                <button
                  type="submit"
                  disabled={FRIENDS_POSTING_DISABLED || submitting}
                  className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-full border border-[#74C0FC] bg-[#74C0FC] px-5 py-2.5 text-sm font-bold text-white shadow-[0_10px_24px_rgba(116,192,252,0.28)] transition hover:border-[#FF8FAB] hover:bg-[#FF8FAB] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <FiSend className="h-4 w-4" aria-hidden />
                  {FRIENDS_POSTING_DISABLED
                    ? "暂停提交"
                    : submitting
                      ? "提交中..."
                      : "评论"}
                </button>
              </div>
            </div>

            {notice && (
              <p className="mt-3 text-sm font-semibold text-[#2F9E44]">
                {notice}
              </p>
            )}
            {error && <p className="mt-3 text-sm text-[#E67700]">{error}</p>}
          </div>
        </div>
      </form>

      {loading && (
        <p className="mt-8 text-sm text-[#6B7280]">加载留言中...</p>
      )}

      {!loading && visibleEntries.length === 0 && (
        <div className="mt-8 rounded-[18px] border border-dashed border-[#D8E9F8] bg-white/70 px-4 py-10 text-center text-sm text-[#6B7280]">
          还没有留言，欢迎留下第一条。
        </div>
      )}

      {visibleEntries.length > 0 && (
        <div className="friends-comments-timeline mt-8">
        {visibleEntries.map((item, index) => {
          const tone = commentToneClass(index);
          const isExpanded = !!expandedThreads[item.id];
          const isReplying = replyTargetId === item.id;
          const replies = flattenThreadReplies(item.replies || []);
          const activeReplyInThread =
            isReplying || replies.some((reply) => reply.id === replyTargetId);

          return (
            <article
              key={item.id}
              className={clsx(
                "friends-comment-thread",
                activeReplyInThread && "friends-comment-thread--active",
              )}
            >
              <div className="contents">
                <CommentAvatar item={item} />
                <div
                  className={clsx(
                    "friends-comment-card",
                    tone,
                  )}
                >
                <div className="friends-comment-header flex items-start justify-between gap-4">
                  <div className="friends-comment-identity min-w-0">
                    <p className="friends-comment-meta flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[#8A7C74]">
                      <span className="friends-comment-name font-bold text-[#5F4B52]">
                        {item.nickname}
                      </span>
                      <span className="friends-comment-time">发表于 {formatTime(item.createdAt)}</span>
                      <span className="rounded-full bg-white/62 px-2 py-0.5 text-[11px] font-semibold text-[#6B7280]">
                        {roleLabel(item)}
                      </span>
                    </p>
                    <p className="mt-1 text-xs text-[#9AA4B2]">
                      {item.ipRegion || "未知地区"}
                    </p>
                  </div>

                  <div className="friends-comment-actions flex shrink-0 items-center gap-2">
                    {item.replyCount > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedThreads((prev) => ({
                            ...prev,
                            [item.id]: !prev[item.id],
                          }))
                        }
                        className="rounded-full border border-white/70 bg-white/58 px-3 py-1 text-xs font-semibold text-[#7B5C61] transition hover:border-[#FF8FAB]"
                      >
                        {isExpanded ? "收起" : `回复 ${item.replyCount}`}
                      </button>
                    )}
                    {!FRIENDS_POSTING_DISABLED && (
                      <button
                        type="button"
                        onClick={() =>
                          setReplyTargetId((current) =>
                            current === item.id ? null : item.id,
                          )
                        }
                        className="inline-flex min-h-[32px] items-center justify-center rounded-full border border-white/70 bg-white/68 px-3 py-1 text-xs font-semibold text-[#5F80C8] transition hover:border-[#74C0FC]"
                        aria-label="回复这条留言"
                      >
                        <FiCornerUpLeft className="h-3.5 w-3.5" aria-hidden />
                      </button>
                    )}
                  </div>
                </div>

                <p className="friends-comment-content mt-4 whitespace-pre-wrap break-words text-[15px] font-semibold leading-8 text-[#2B2B2B]">
                  {item.content}
                </p>

                {isReplying && (
                  <div className="friends-comment-reply-editor relative z-30 mt-4 rounded-[18px] border border-white/70 bg-white/54 p-4">
                    {!user ? (
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <p className="text-sm text-[#6B7280]">
                          回复前也需要先登录哦。
                        </p>
                        <Link
                          to="/login"
                          className="inline-flex min-h-[40px] items-center justify-center rounded-full border border-[#74C0FC] bg-white px-4 py-2 text-sm font-semibold text-[#2B2B2B]"
                        >
                          去登录
                        </Link>
                      </div>
                    ) : (
                      <>
                        <textarea
                          value={replyDrafts[item.id] || ""}
                          onChange={(event) =>
                            setReplyDrafts((prev) => ({
                              ...prev,
                              [item.id]: event.target.value,
                            }))
                          }
                          maxLength={FRIEND_REPLY_MAX_LENGTH}
                          rows={3}
                          placeholder="在这条申请下面回复..."
                          className="w-full resize-y rounded-2xl border border-[#D8E9F8] bg-white/70 px-4 py-3 text-sm leading-7 text-[#2B2B2B] outline-none transition focus:border-[#74C0FC]"
                        />
                        <div className="friends-comment-editor-toolbar mt-3 flex flex-wrap items-center gap-3">
                          <div className="friends-comment-emoji">
                            <EmojiPicker
                              disabled={replySubmittingId === item.id}
                              onPick={(emoji) => onPickReplyEmoji(item.id, emoji)}
                            />
                          </div>
                          <p className="text-xs text-[#8A7C74]">
                            {(replyDrafts[item.id] || "").length}/
                            {FRIEND_REPLY_MAX_LENGTH}
                          </p>
                          <button
                            type="button"
                            onClick={() => onReplySubmit(item.id)}
                            disabled={replySubmittingId === item.id}
                            className="inline-flex min-h-[38px] items-center justify-center rounded-full border border-[#74C0FC] bg-white px-4 py-2 text-sm font-semibold text-[#2B2B2B] transition hover:border-[#FF8FAB] disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            {replySubmittingId === item.id
                              ? "回复中..."
                              : "提交回复"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setReplyTargetId(null)}
                            className="inline-flex min-h-[38px] items-center justify-center rounded-full border border-[#E7D8C7] bg-[#FFF8F1] px-4 py-2 text-sm font-semibold text-[#6B7280]"
                          >
                            取消
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {isExpanded && replies.length > 0 && (
                  <div className="friends-comment-replies">
                    {replies.map((reply) => {
                      const isReplyingToReply = replyTargetId === reply.id;
                      const replyOffset =
                        Math.min(Math.max(reply.depth - 1, 0), 2) * 12;

                      return (
                        <div
                          key={reply.id}
                          className={clsx(
                            "friends-comment-reply",
                            isReplyingToReply && "friends-comment-reply--active",
                          )}
                          style={{ "--reply-indent": `${replyOffset}px` }}
                        >
                          <div className="contents">
                            <CommentAvatar item={reply} compact />
                            <div className="friends-comment-reply-card">
                              <div className="friends-comment-header flex items-start justify-between gap-3">
                                <p className="friends-comment-meta flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#8A7C74]">
                                  <span className="friends-comment-name font-bold text-[#5F4B52]">
                                    {reply.nickname}
                                  </span>
                                  <span className="friends-comment-time">
                                    发表于 {formatTime(reply.createdAt)}
                                  </span>
                                  <span>{roleLabel(reply)}</span>
                                </p>
                                {!FRIENDS_POSTING_DISABLED && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setReplyTargetId((current) =>
                                        current === reply.id ? null : reply.id,
                                      )
                                    }
                                    className="friends-comment-actions inline-flex min-h-[30px] shrink-0 items-center justify-center rounded-full border border-white/70 bg-white/70 px-2.5 py-1 text-xs font-semibold text-[#5F80C8] transition hover:border-[#74C0FC]"
                                    aria-label="回复这条留言"
                                  >
                                    <FiCornerUpLeft
                                      className="h-3.5 w-3.5"
                                      aria-hidden
                                    />
                                  </button>
                                )}
                              </div>
                              <p className="friends-comment-content mt-3 whitespace-pre-wrap break-words text-sm leading-7 text-[#4B5563]">
                                {reply.content}
                              </p>
                            </div>
                          </div>

                          {isReplyingToReply && (
                            <div className="friends-comment-reply-form relative z-30 rounded-[18px] border border-white/70 bg-white/54 p-4">
                              {!user ? (
                                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                                  <p className="text-sm text-[#6B7280]">
                                    回复前也需要先登录哦。
                                  </p>
                                  <Link
                                    to="/login"
                                    className="inline-flex min-h-[40px] items-center justify-center rounded-full border border-[#74C0FC] bg-white px-4 py-2 text-sm font-semibold text-[#2B2B2B]"
                                  >
                                    去登录
                                  </Link>
                                </div>
                              ) : (
                                <>
                                  <textarea
                                    value={replyDrafts[reply.id] || ""}
                                    onChange={(event) =>
                                      setReplyDrafts((prev) => ({
                                        ...prev,
                                        [reply.id]: event.target.value,
                                      }))
                                    }
                                    maxLength={FRIEND_REPLY_MAX_LENGTH}
                                    rows={3}
                                    placeholder="接着这条回复往下说..."
                                    className="w-full resize-y rounded-2xl border border-[#D8E9F8] bg-white/70 px-4 py-3 text-sm leading-7 text-[#2B2B2B] outline-none transition focus:border-[#74C0FC]"
                                  />
                                  <div className="friends-comment-editor-toolbar mt-3 flex flex-wrap items-center gap-3">
                                    <div className="friends-comment-emoji">
                                      <EmojiPicker
                                        disabled={replySubmittingId === reply.id}
                                        onPick={(emoji) =>
                                          onPickReplyEmoji(reply.id, emoji)
                                        }
                                      />
                                    </div>
                                    <p className="text-xs text-[#8A7C74]">
                                      {(replyDrafts[reply.id] || "").length}/
                                      {FRIEND_REPLY_MAX_LENGTH}
                                    </p>
                                    <button
                                      type="button"
                                      onClick={() => onReplySubmit(reply.id)}
                                      disabled={replySubmittingId === reply.id}
                                      className="inline-flex min-h-[38px] items-center justify-center rounded-full border border-[#74C0FC] bg-white px-4 py-2 text-sm font-semibold text-[#2B2B2B] transition hover:border-[#FF8FAB] disabled:cursor-not-allowed disabled:opacity-60"
                                    >
                                      {replySubmittingId === reply.id
                                        ? "回复中..."
                                        : "提交回复"}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setReplyTargetId(null)}
                                      className="inline-flex min-h-[38px] items-center justify-center rounded-full border border-[#E7D8C7] bg-[#FFF8F1] px-4 py-2 text-sm font-semibold text-[#6B7280]"
                                    >
                                      取消
                                    </button>
                                  </div>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
                </div>
              </div>
            </article>
          );
        })}
        </div>
      )}

      {!loading && hasHiddenComments && (
        <div className="friends-comments-more mt-5 flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={() => setVisibleSteps((steps) => steps + 1)}
            className="inline-flex min-h-[40px] items-center justify-center rounded-full border border-[#D8E9F8] bg-white/76 px-5 py-2 text-sm font-bold text-[#5F80C8] shadow-[0_10px_24px_rgba(95,75,82,0.08)] transition hover:border-[#FF8FAB] hover:text-[#FF8FAB]"
          >
            显示更多
          </button>
          <p className="text-xs font-semibold text-[#8A7C74]">
            已显示 {visibleEntries.length}/{entries.length} 条
          </p>
        </div>
      )}
    </section>
  );
};

export default FriendsApplicationBoard;
