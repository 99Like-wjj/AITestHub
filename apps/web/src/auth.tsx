import { useState, useEffect, useRef, type FormEvent } from 'react';
import { api, describeError } from './api';
import { passwordSchema } from '../../../packages/contracts/src/identity';
import type { mountOrbit } from './auth-orbit';
import './auth.css';
type AuthMode = 'login' | 'register' | 'help' | 'reset';

interface AuthValues {
  account: string;
  displayName: string;
  password: string;
  confirmPassword: string;
  resetCode: string;
}

export const passwordRules = [
  { required: true, message: '请输入密码' },
  {
    validator: async (_rule: unknown, value: unknown) => {
      if (value == null || value === '') return;
      const checked = passwordSchema.safeParse(value);
      if (!checked.success)
        throw new Error(
          checked.error.issues[0]?.message ?? '密码须包含字母和特殊符号',
        );
    },
  },
];

const shapes = {
  user: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4.5 21v-2a7.5 5 0 0 1 15 0v2',
  lock: 'M7 10V7a5 5 0 1 1 10 0v3M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2zm6 5v2',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  hide: 'M3 3l18 18M9 5.4A10 10 0 0 1 12 5c6.5 0 10 7 10 7s-1 2.2-3.4 4M15 18.6c-.95.27-2 .4-3 .4C5.5 19 2 12 2 12s1.2-2.8 4.4-5M10 10a3 3 0 0 0 4 4',
  key: 'M15 15a6 6 0 1 0-5.7-4.1L3 17v4h4v-3h3l3.1-3.2M16 8h.05',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  pause: 'M8 5v14m8-14v14',
  play: 'M6 4.5 19 12 6 19.5z',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v5m0-9v.1',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4M17.6 17.6 19 19m0-14-1.4 1.4M6.4 17.6 5 19',
  moon: 'M20.5 15a9 9 0 0 1-12-12 9 9 0 1 0 12 12Z',
};

function Icon({ name }: { name: keyof typeof shapes }) {
  return (
    <svg className="auth-symbol" viewBox="0 0 24 24" aria-hidden="true">
      <path d={shapes[name]} />
    </svg>
  );
}
const heading = {
  login: ['欢迎回来', '登录你的 AITestHub 工作空间'],
  register: ['创建账号', '注册后即可使用个人对话。项目权限由管理员添加。'],
  help: ['忘记密码', '请联系平台管理员协助重置密码。'],
  reset: ['设置新密码', '请使用管理员提供的一次性重置凭据。'],
};
const fields = {
  account: ['账号', 'user', '请输入账号', 'username', 64],
  displayName: ['姓名', 'user', '请输入姓名', 'name', 50],
  resetCode: ['一次性重置凭据', 'key', '请输入重置凭据', 'off', undefined],
  password: ['密码', 'lock', '请输入密码', 'current-password', 128],
  confirmPassword: ['确认密码', 'lock', '请再次输入密码', 'new-password', 128],
} as const;
const forms = {
  login: ['account', 'password'],
  register: ['account', 'displayName', 'password', 'confirmPassword'],
  reset: ['resetCode', 'password', 'confirmPassword'],
  help: [],
} as const;
type Field = keyof AuthValues;
const empty: AuthValues = {
  account: '',
  displayName: '',
  password: '',
  confirmPassword: '',
  resetCode: '',
};
function check(key: Field, values: AuthValues, mode: AuthMode) {
  const v = values[key];
  if (!v || (key === 'displayName' && !v.trim())) return fields[key][2];
  if (key === 'account' && !/^[A-Za-z0-9._-]{3,64}$/.test(v))
    return '账号为 3–64 位字母、数字、点、下划线或短横线';
  if (key === 'password' && mode !== 'login') {
    const parsed = passwordSchema.safeParse(v);
    if (!parsed.success)
      return parsed.error.issues[0]?.message ?? fields.password[2];
  }
  if (key === 'confirmPassword' && v !== values.password)
    return '两次密码不一致';
  return '';
}
export function AuthPage({
  onLogin,
  initialMessage,
}: {
  onLogin: () => Promise<void>;
  initialMessage?: string;
}) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [pending, setPending] = useState(false),
    [notice, setNotice] = useState(initialMessage),
    [error, setError] = useState<string>();
  const [values, setValues] = useState(empty);
  const [feedback, setFeedback] = useState<Partial<Record<Field, string>>>({});
  const [shown, setShown] = useState<Partial<Record<Field, boolean>>>({});
  const [bright, setBright] = useState(false);
  const [running, setRunning] = useState(
    () => !matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const sky = useRef<HTMLCanvasElement>(null),
    scene = useRef<HTMLCanvasElement>(null),
    panel = useRef<HTMLElement>(null);
  const orbit = useRef<ReturnType<typeof mountOrbit> | null>(null),
    options = useRef({ bright, running, focused: false });
  useEffect(() => {
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setRunning(!mq.matches);
    mq.addEventListener('change', update);
    let disposed = false;
    void import('./auth-orbit')
      .then(({ mountOrbit }) => {
        if (!disposed && sky.current && scene.current && panel.current)
          orbit.current = mountOrbit(
            sky.current,
            scene.current,
            panel.current,
            options,
          );
      })
      .catch(() => {
        if (!disposed) setRunning(false);
      });
    return () => {
      disposed = true;
      mq.removeEventListener('change', update);
      orbit.current?.dispose();
      orbit.current = null;
    };
  }, []);
  useEffect(() => {
    options.current.bright = bright;
    options.current.running = running;
    orbit.current?.sync();
  }, [bright, running]);
  function clearPrivate() {
    setValues((v) => ({ ...empty, account: v.account }));
    setFeedback({});
    setShown({});
    options.current.focused = false;
  }
  function changeMode(next: AuthMode) {
    if (pending) return;
    clearPrivate();
    setError(undefined);
    setNotice(undefined);
    setMode(next);
    if (running)
      panel.current?.animate(
        [
          { opacity: 0.55, transform: 'translateY(12px)' },
          { opacity: 1, transform: 'translateY(0)' },
        ],
        { duration: 320, easing: 'cubic-bezier(.22,.8,.24,1)' },
      );
    window.scrollTo(0, 0);
  }
  async function submit(values: AuthValues) {
    setPending(true);
    orbit.current?.pulse();
    setError(undefined);
    try {
      if (mode === 'login') {
        await api('/auth/login', {
          method: 'POST',
          body: { account: values.account, password: values.password },
        });
        await onLogin();
      } else if (mode === 'register') {
        await api('/auth/register', {
          method: 'POST',
          body: {
            account: values.account,
            displayName: values.displayName,
            password: values.password,
          },
        });
        clearPrivate();
        setNotice('账号已创建，请登录。');
        setMode('login');
      } else if (mode === 'reset') {
        await api('/auth/reset-password', {
          method: 'POST',
          body: { resetCode: values.resetCode, newPassword: values.password },
        });
        clearPrivate();
        setNotice('密码已设置，请重新登录。');
        setMode('login');
      }
    } catch (err) {
      setError(describeError(err));
    } finally {
      setPending(false);
    }
  }

  function finish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || mode === 'help') return;
    const errors: Partial<Record<Field, string>> = {};
    let first: Field | undefined;
    for (const key of forms[mode]) {
      const msg = check(key, values, mode);
      if (msg) {
        first ??= key;
        errors[key] = msg;
      }
    }
    setFeedback(errors);
    if (first) document.getElementById(first)?.focus();
    else void submit(values);
  }
  function field(id: Field) {
    const [label, mark, hint, completion, max] = fields[id],
      secret = mark !== 'user',
      title = id === 'password' && mode === 'reset' ? '新密码' : label;
    return (
      <div className={'auth-group' + (feedback[id] ? ' invalid' : '')} key={id}>
        <div className="auth-label">
          <label htmlFor={id}>{title}</label>
          {mode === 'login' && id === 'password' && (
            <button
              type="button"
              className="auth-link"
              disabled={pending}
              onClick={() => changeMode('help')}
            >
              忘记密码？
            </button>
          )}
        </div>
        <div className="auth-entry">
          <Icon name={mark} />
          <input
            id={id}
            name={id}
            required
            maxLength={max}
            autoComplete={
              id === 'password' && mode !== 'login'
                ? 'new-password'
                : completion
            }
            autoCapitalize="none"
            spellCheck={false}
            disabled={pending}
            type={secret && !shown[id] ? 'password' : 'text'}
            placeholder={
              id === 'password' && mode !== 'login'
                ? '8–128 位，包含字母和特殊符号'
                : hint
            }
            aria-invalid={!!feedback[id]}
            aria-describedby={'error-' + id}
            value={values[id]}
            onChange={(e) => {
              const next = { ...values, [id]: e.target.value };
              setValues(next);
              if (feedback[id] || feedback.confirmPassword)
                setFeedback((current) => ({
                  ...current,
                  ...(current[id] ? { [id]: check(id, next, mode) } : {}),
                  ...(current.confirmPassword
                    ? { confirmPassword: check('confirmPassword', next, mode) }
                    : {}),
                }));
            }}
            onFocus={() => {
              options.current.focused = true;
            }}
            onBlur={() => {
              options.current.focused = false;
            }}
          />
          {secret && (
            <button
              className="eye"
              type="button"
              aria-label={(shown[id] ? '隐藏' : '显示') + title}
              disabled={pending}
              onClick={() => {
                setShown((prev) => ({ ...prev, [id]: !prev[id] }));
                document.getElementById(id)?.focus();
              }}
            >
              <Icon name={shown[id] ? 'hide' : 'eye'} />
            </button>
          )}
        </div>
        <div className="auth-error" aria-live="polite" id={'error-' + id}>
          {feedback[id]}
        </div>
      </div>
    );
  }
  return (
    <div className="night-auth" data-theme={bright ? 'light' : 'dark'}>
      <div className="auth-scene" aria-hidden="true">
        <canvas ref={sky} className="auth-ambient" />
        <canvas ref={scene} className="auth-orbit" />
      </div>
      <header>
        <div className="auth-brand">
          <img src="/ath-night.svg" alt="" />
          <span>AITestHub</span>
        </div>
        <div className="auth-controls">
          <button
            type="button"
            aria-label={running ? '暂停动效' : '开启动效'}
            onClick={() => setRunning((v) => !v)}
          >
            <Icon name={running ? 'pause' : 'play'} />
          </button>
          <button
            type="button"
            aria-label={bright ? '切换到深色' : '切换到浅色'}
            onClick={() => setBright((v) => !v)}
          >
            <Icon name={bright ? 'moon' : 'sun'} />
          </button>
        </div>
      </header>
      <main>
        <section
          className="auth-panel"
          ref={panel}
          data-view={mode}
          aria-labelledby="welcome-title"
        >
          <h1 id="welcome-title">{heading[mode][0]}</h1>
          <p className="auth-sub">{heading[mode][1]}</p>
          {error && (
            <p className="auth-notice" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p className="auth-notice" role="status">
              {notice}
            </p>
          )}
          {mode === 'help' ? (
            <>
              <div className="auth-note">
                <Icon name="info" />
                <p>
                  <strong>核验身份后可领取一次性凭据。</strong>
                  <br />
                  管理员无法查看你的原密码。取得凭据后，即可在这里设置新密码。
                </p>
              </div>
              <button
                type="button"
                className="auth-submit"
                onClick={() => changeMode('reset')}
              >
                已有凭据，设置新密码
                <Icon name="arrow" />
              </button>
              <button
                type="button"
                className="auth-back"
                onClick={() => changeMode('login')}
              >
                返回登录
              </button>
            </>
          ) : (
            <>
              <form key={mode} noValidate onSubmit={finish} aria-busy={pending}>
                {forms[mode].map(field)}
                <button
                  className="auth-submit"
                  type="submit"
                  disabled={pending}
                >
                  {pending && <span className="busy" />}
                  {mode === 'login'
                    ? pending
                      ? '正在登录'
                      : '登录'
                    : mode === 'register'
                      ? pending
                        ? '正在注册'
                        : '注册账号'
                      : pending
                        ? '正在设置'
                        : '设置新密码'}
                  {!pending && <Icon name="arrow" />}
                </button>
              </form>
              <p className="auth-bottom">
                {mode === 'login'
                  ? '还没有账号？'
                  : mode === 'register'
                    ? '已有账号？'
                    : ''}
                <button
                  type="button"
                  className="auth-link"
                  disabled={pending}
                  onClick={() =>
                    changeMode(mode === 'login' ? 'register' : 'login')
                  }
                >
                  {mode === 'login' ? '注册账号' : '返回登录'}
                </button>
              </p>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
