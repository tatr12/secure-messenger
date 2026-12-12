import { useEffect, useRef, useState } from 'react';
import {
  ChevronRight,
  MonitorSmartphone,
  Pencil,
  Settings,
  ShieldCheck,
  Upload,
  UserRound,
  X,
} from 'lucide-react';

import {
  formatPublicKeyFingerprint,
  getPublicKeyFingerprint,
} from '../../../../crypto';
import { isSafeAvatarDataUrl } from '../../../../avatarImage';
import AvatarPreviewDialog from '../../../../ui/AvatarPreviewDialog/AvatarPreviewDialog';
import UserAvatar from '../../../../ui/UserAvatar/UserAvatar';

import { readThemePreference, saveThemePreference } from '../../../../themePreference';

import './AccountCenter.css';

const viewDetails = {
  profile: {
    eyebrow: 'Аккаунт',
    title: 'Профиль',
    description: 'Ваши данные в VØIDEN',
  },
  settings: {
    eyebrow: 'Аккаунт',
    title: 'Настройки',
    description: 'Профиль и безопасность',
  },
  sessions: {
    eyebrow: 'Безопасность',
    title: 'Устройства и сессии',
    description: 'Устройства, на которых выполнен вход в VØIDEN',
  },
  security: {
    eyebrow: 'Безопасность',
    title: 'Шифрование',
    description: 'Управление ключом E2EE этого аккаунта',
  },
};

function sessionDeviceName(userAgent) {
  if (!userAgent) return 'Неизвестное устройство';

  const browser = userAgent.includes('Firefox/')
    ? 'Firefox'
    : userAgent.includes('Edg/')
      ? 'Edge'
      : userAgent.includes('Chrome/')
        ? 'Chrome'
        : userAgent.includes('Safari/')
          ? 'Safari'
          : 'Браузер';
  const platform = userAgent.includes('Windows')
    ? 'Windows'
    : userAgent.includes('Macintosh')
      ? 'macOS'
      : userAgent.includes('Android')
        ? 'Android'
        : userAgent.includes('iPhone') || userAgent.includes('iPad')
          ? 'iOS'
          : userAgent.includes('Linux')
            ? 'Linux'
            : 'устройство';

  return `${browser} · ${platform}`;
}

function sessionLastUsed(value) {
  if (!value) return 'Время неизвестно';

  return new Date(value).toLocaleString('ru-RU', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export default function AccountCenter({
  initialView = 'profile',
  profile,
  sessions = [],
  sessionsLoading = false,
  onClose,
  onLoadSessions,
  onRevokeSession,
  onRevokeOtherSessions,
  onSaveProfile,
  onChangeAvatar,
  e2eeKey = null,
  onRotateE2EEKey,
}) {
  const [theme, setTheme] = useState(readThemePreference);
  const [activeView, setActiveView] = useState(initialView);
  const [draftName, setDraftName] = useState(profile.displayName || '');
  const [draftBio, setDraftBio] = useState(profile.bio || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingAvatar, setSavingAvatar] = useState(false);
  const [revokingSessionId, setRevokingSessionId] = useState(null);
  const [confirmRevokeOthers, setConfirmRevokeOthers] = useState(false);
  const [revokingOthers, setRevokingOthers] = useState(false);
  const [keyFingerprint, setKeyFingerprint] = useState(null);
  const [rotationPassword, setRotationPassword] = useState('');
  const [confirmRotation, setConfirmRotation] = useState(false);
  const [rotatingKey, setRotatingKey] = useState(false);
  const [avatarPreviewOpen, setAvatarPreviewOpen] = useState(false);
  const avatarInputRef = useRef(null);
  const details = viewDetails[activeView];
  const hasOtherSessions = sessions.some((session) => !session.current);

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    let active = true;
    const fingerprintRequest = e2eeKey?.publicKey
      ? getPublicKeyFingerprint(e2eeKey.publicKey)
      : Promise.resolve(null);

    void fingerprintRequest
      .then((fingerprint) => {
        if (active) setKeyFingerprint(fingerprint);
      })
      .catch(() => {
        if (active) setKeyFingerprint(null);
      });

    return () => {
      active = false;
    };
  }, [e2eeKey]);

  const openView = (view) => {
    setActiveView(view);
    if (view === 'sessions') onLoadSessions();
  };

  const handleProfileSubmit = async (event) => {
    event.preventDefault();
    if (!draftName.trim() || savingProfile) return;

    setSavingProfile(true);
    try {
      const saved = await onSaveProfile(draftName.trim(), draftBio.trim());
      if (saved) setActiveView('profile');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleAvatarChange = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || savingAvatar || !onChangeAvatar) return;
    setSavingAvatar(true);
    try {
      await onChangeAvatar(file);
    } finally {
      setSavingAvatar(false);
    }
  };

  const hasAvatar = isSafeAvatarDataUrl(profile.avatarUrl);

  const handleSessionRevoke = async (sessionId) => {
    if (revokingSessionId) return;

    setRevokingSessionId(sessionId);
    try {
      await onRevokeSession(sessionId);
    } finally {
      setRevokingSessionId(null);
    }
  };

  const handleRevokeOthers = async () => {
    if (revokingOthers) return;

    setRevokingOthers(true);
    try {
      const revoked = await onRevokeOtherSessions();
      if (revoked) setConfirmRevokeOthers(false);
    } finally {
      setRevokingOthers(false);
    }
  };

  const handleKeyRotation = async (event) => {
    event.preventDefault();
    if (!rotationPassword || rotatingKey || !onRotateE2EEKey) return;

    setRotatingKey(true);
    try {
      const rotated = await onRotateE2EEKey(rotationPassword);
      if (rotated) {
        setConfirmRotation(false);
      }
    } finally {
      setRotationPassword('');
      setRotatingKey(false);
    }
  };

  return (
    <div className="account-center__overlay" onClick={onClose}>
      <section
        className="account-center"
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-center-title"
        onClick={(event) => event.stopPropagation()}
      >
        <aside className="account-center__navigation">
          <div className="account-center__mark">VØ</div>
          <nav aria-label="Разделы аккаунта">
            <button
              className={activeView === 'profile' ? 'is-active' : ''}
              type="button"
              onClick={() => openView('profile')}
            >
              <UserRound size={18} />
              Профиль
            </button>
            <button
              className={activeView === 'settings' ? 'is-active' : ''}
              type="button"
              onClick={() => openView('settings')}
            >
              <Settings size={18} />
              Настройки
            </button>
            <button
              className={activeView === 'sessions' ? 'is-active' : ''}
              type="button"
              onClick={() => openView('sessions')}
            >
              <MonitorSmartphone size={18} />
              Сессии
            </button>
            <button
              className={activeView === 'security' ? 'is-active' : ''}
              type="button"
              onClick={() => openView('security')}
            >
              <ShieldCheck size={18} />
              Шифрование
            </button>
          </nav>
        </aside>

        <div className="account-center__content">
          <header className="account-center__heading">
            <div>
              <span>{details.eyebrow}</span>
              <h2 id="account-center-title">{details.title}</h2>
              <p>{details.description}</p>
            </div>
            <button
              className="account-center__close"
              type="button"
              aria-label="Закрыть"
              onClick={onClose}
            >
              <X size={19} />
            </button>
          </header>

          {activeView === 'profile' && (
            <div className="account-profile">
              <div className="account-profile__hero">
                <button
                  className="account-profile__avatar"
                  type="button"
                  disabled={!hasAvatar}
                  title={hasAvatar ? 'Открыть фото профиля' : undefined}
                  onClick={() => setAvatarPreviewOpen(true)}
                >
                  <UserAvatar
                    avatarUrl={profile.avatarUrl}
                    displayName={profile.displayName}
                    username={profile.username}
                    online
                    size="lg"
                    shape="rounded"
                  />
                </button>
                <div>
                  <h3>{profile.displayName || profile.username}</h3>
                  <p>@{profile.username}</p>
                  <span>● В сети</span>
                </div>
              </div>

              <dl className="account-profile__details">
                <div>
                  <dt>О себе</dt>
                  <dd>{profile.bio || 'Описание не заполнено'}</dd>
                </div>
                <div>
                  <dt>Email</dt>
                  <dd>{profile.email || 'Не указан'}</dd>
                </div>
              </dl>

              <div className="account-center__actions">
                <button type="button" onClick={() => openView('settings')}>
                  <Pencil size={17} />
                  Редактировать профиль
                </button>
                <button type="button" onClick={() => openView('sessions')}>
                  <MonitorSmartphone size={17} />
                  Устройства и сессии
                </button>
              </div>
            </div>
          )}

          {activeView === 'settings' && (
            <form className="account-settings" onSubmit={handleProfileSubmit}>
              <section className="account-settings__section">
                <label className="account-settings__theme">
                  <strong>Тема оформления</strong>
                  <select value={theme} onChange={(event) => {
                    const preference = event.target.value;
                    setTheme(preference);
                    saveThemePreference(preference);
                  }}>
                    <option value="light">Светлая</option>
                    <option value="dark">Тёмная</option>
                    <option value="system">Как на устройстве</option>
                  </select>
                </label>
              </section>
              <div className="account-settings__section">
                <div className="account-settings__section-heading">
                  <div className="account-settings__icon">
                    <UserRound size={18} />
                  </div>
                  <div>
                    <h3>Публичный профиль</h3>
                    <p>Эти данные видят ваши собеседники</p>
                  </div>
                </div>

                <div className="account-settings__avatar-control">
                  <button
                    className="account-settings__avatar-preview"
                    type="button"
                    disabled={!hasAvatar}
                    title={hasAvatar ? 'Открыть фото профиля' : undefined}
                    onClick={() => setAvatarPreviewOpen(true)}
                  >
                    <UserAvatar
                      avatarUrl={profile.avatarUrl}
                      displayName={profile.displayName}
                      username={profile.username}
                      size="sm"
                      shape="rounded"
                    />
                  </button>
                  <div>
                    <strong>Фото профиля</strong>
                    <p>Выберите изображение из галереи. Оно будет уменьшено перед загрузкой.</p>
                    <input
                      ref={avatarInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      hidden
                      onChange={handleAvatarChange}
                    />
                    <button
                      className="account-settings__avatar-button"
                      type="button"
                      disabled={savingAvatar}
                      onClick={() => avatarInputRef.current?.click()}
                    >
                      <Upload size={15} />
                      {savingAvatar ? 'Сохраняем…' : 'Выбрать фото'}
                    </button>
                  </div>
                </div>

                <label>
                  Отображаемое имя
                  <input
                    type="text"
                    maxLength={80}
                    value={draftName}
                    onChange={(event) => setDraftName(event.target.value)}
                    autoComplete="name"
                    required
                  />
                </label>

                <label>
                  О себе
                  <textarea
                    maxLength={255}
                    rows={4}
                    value={draftBio}
                    onChange={(event) => setDraftBio(event.target.value)}
                  />
                  <span>{draftBio.length}/255</span>
                </label>

                <button
                  className="account-settings__save"
                  type="submit"
                  disabled={!draftName.trim() || savingProfile}
                >
                  {savingProfile ? 'Сохранение…' : 'Сохранить изменения'}
                </button>
              </div>

              <button
                className="account-settings__security"
                type="button"
                onClick={() => openView('security')}
              >
                <span className="account-settings__icon">
                  <ShieldCheck size={18} />
                </span>
                <span>
                  <strong>Безопасность аккаунта</strong>
                  <small>Ключ E2EE, устройства и завершение сессий</small>
                </span>
                <ChevronRight size={18} />
              </button>
            </form>
          )}

          {activeView === 'sessions' && (
            <div className="account-sessions">
              {sessionsLoading && (
                <div className="account-sessions__empty">Загрузка…</div>
              )}

              {!sessionsLoading && sessions.length === 0 && (
                <div className="account-sessions__empty">
                  Активные сессии не найдены
                </div>
              )}

              {!sessionsLoading &&
                sessions.map((session) => (
                  <article className="account-session" key={session.id}>
                    <div className="account-session__icon">
                      <MonitorSmartphone size={19} />
                    </div>
                    <div className="account-session__details">
                      <div className="account-session__name">
                        {sessionDeviceName(session.user_agent)}
                        {session.current && <span>Текущая</span>}
                      </div>
                      <div className="account-session__time">
                        Активность: {sessionLastUsed(session.last_used_at)}
                      </div>
                    </div>
                    {!session.current && (
                      <button
                        className="account-session__revoke"
                        type="button"
                        disabled={revokingSessionId === session.id}
                        onClick={() => handleSessionRevoke(session.id)}
                      >
                        {revokingSessionId === session.id
                          ? 'Завершение…'
                          : 'Завершить'}
                      </button>
                    )}
                  </article>
                ))}

              {!sessionsLoading && hasOtherSessions && (
                <section className="account-sessions__security-action">
                  <div>
                    <strong>Завершить другие сессии</strong>
                    <p>Вы останетесь в VØIDEN на этом устройстве.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setConfirmRevokeOthers(true)}
                  >
                    Завершить все
                  </button>
                </section>
              )}
            </div>
          )}

          {activeView === 'security' && (
            <div className="account-security">
              <section className="account-security__key-card">
                <div className="account-settings__section-heading">
                  <div className="account-settings__icon">
                    <ShieldCheck size={18} />
                  </div>
                  <div>
                    <h3>Активный E2EE-ключ</h3>
                    <p>Им шифруются новые сообщения этого аккаунта</p>
                  </div>
                </div>

                {e2eeKey ? (
                  <dl className="account-security__key-details">
                    <div>
                      <dt>Статус</dt>
                      <dd><span className="account-security__status">Активен</span></dd>
                    </div>
                    <div>
                      <dt>Идентификатор</dt>
                      <dd><code>{e2eeKey.keyId}</code></dd>
                    </div>
                    <div>
                      <dt>Отпечаток</dt>
                      <dd>
                        <code>
                          {keyFingerprint
                            ? formatPublicKeyFingerprint(keyFingerprint)
                            : 'Проверяем…'}
                        </code>
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <p className="account-security__unavailable">
                    Данные активного ключа пока недоступны. Перезайдите в аккаунт,
                    прежде чем менять ключ шифрования.
                  </p>
                )}
              </section>

              <section className="account-security__rotation">
                <div>
                  <strong>Обновить ключ шифрования</strong>
                  <p>
                    VØIDEN создаст новый ключ на этом устройстве. Предыдущий
                    ключ останется для расшифровки истории, а новые сообщения
                    будут использовать новый.
                  </p>
                </div>

                {!confirmRotation ? (
                  <button
                    type="button"
                    disabled={!e2eeKey || !onRotateE2EEKey}
                    onClick={() => setConfirmRotation(true)}
                  >
                    Обновить ключ
                  </button>
                ) : (
                  <form onSubmit={handleKeyRotation}>
                    <label>
                      Подтвердите пароль аккаунта
                      <input
                        type="password"
                        value={rotationPassword}
                        onChange={(event) => setRotationPassword(event.target.value)}
                        autoComplete="current-password"
                        minLength={8}
                        disabled={rotatingKey}
                        required
                      />
                    </label>
                    <p className="account-security__notice">
                      Это не меняет пароль и не завершает другие сессии.
                    </p>
                    <div className="account-security__rotation-actions">
                      <button
                        type="button"
                        disabled={rotatingKey}
                        onClick={() => {
                          setRotationPassword('');
                          setConfirmRotation(false);
                        }}
                      >
                        Отмена
                      </button>
                      <button
                        type="submit"
                        disabled={rotationPassword.length < 8 || rotatingKey}
                      >
                        {rotatingKey ? 'Обновление…' : 'Подтвердить и обновить'}
                      </button>
                    </div>
                  </form>
                )}
              </section>
            </div>
          )}

          {confirmRevokeOthers && (
            <div className="account-session-confirm" role="alertdialog">
              <div>
                <strong>Завершить все другие сессии?</strong>
                <p>
                  На других устройствах потребуется войти в аккаунт снова.
                </p>
              </div>
              <div className="account-session-confirm__actions">
                <button
                  type="button"
                  onClick={() => setConfirmRevokeOthers(false)}
                  disabled={revokingOthers}
                >
                  Отмена
                </button>
                <button
                  className="account-session-confirm__danger"
                  type="button"
                  onClick={handleRevokeOthers}
                  disabled={revokingOthers}
                >
                  {revokingOthers ? 'Завершение…' : 'Завершить все'}
                </button>
              </div>
            </div>
          )}
        </div>
      </section>
      {avatarPreviewOpen && (
        <AvatarPreviewDialog
          avatarUrl={profile.avatarUrl}
          displayName={profile.displayName}
          username={profile.username}
          onClose={() => setAvatarPreviewOpen(false)}
        />
      )}
    </div>
  );
}
