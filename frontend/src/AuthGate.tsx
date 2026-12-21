import { API_BASE } from "./deploymentConfig";
import { useEffect, useState, type ReactNode } from "react";
import { Video, Eye, EyeOff, ArrowRight, Sparkles } from "lucide-react";
import "./auth.css";

export type User = {
  id: number;
  name: string;
  email: string;
};

type Props = {
  children: (user: User, logout: () => void) => ReactNode;
};

const API = `${API_BASE}/api/auth`;
const TOKEN = "intellimeet_session";

export default function AuthGate({ children }: Props) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [signup, setSignup] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {

    const token = sessionStorage.getItem(TOKEN);

    if (!token) {
      setLoading(false);
      return;
    }

    fetch(`${API}/me`, {
      headers: { Authorization: `Bearer ${token}` }
    })
      .then(async response => {
        if (!response.ok) {
          sessionStorage.removeItem(TOKEN);
          return;
        }
        setUser(await response.json());
      })
      .catch(() => setError("Unable to connect to the server."))
      .finally(() => setLoading(false));
  }, []);

  async function authenticate() {
    setBusy(true);
    setError("");

    try {
      const response = await fetch(
        `${API}/${signup ? "signup" : "signin"}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(signup
            ? { name, email, password }
            : { email, password }
          )
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          typeof data.detail === "string"
            ? data.detail
            : "Unable to authenticate"
        );
      }

      sessionStorage.setItem(TOKEN, data.token);
      setUser(data.user);
      setPassword("");

    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Something went wrong"
      );
    } finally {
      setBusy(false);
    }
  }

  function logout() {
    const token = sessionStorage.getItem(TOKEN);

    if (token) {
      void fetch(`${API}/logout`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` }
      }).catch(() => {});
    }

    sessionStorage.removeItem(TOKEN);
    setUser(null);
  }

  if (loading) {
    return <div className="auth-loading">Opening IntelliMeet...</div>;
  }

  if (user) return <>{children(user, logout)}</>;

  return (
    <div className="auth-shell">
      <section className="auth-showcase">
        <div className="auth-brand">
          <div className="brand-icon"><Video size={24}/></div>
          intelli<span>meet.</span>
        </div>

        <div className="auth-art">
          <div className="auth-orbit orbit-a"/>
          <div className="auth-orbit orbit-b"/>
          <div className="auth-orbit orbit-c"/>
          <div className="auth-core"><Video size={62}/></div>
          <div className="auth-float"><Sparkles size={19}/> Intelligent collaboration</div>
        </div>

        <div className="auth-tagline">
          <h1>Good conversations.<br/>Better teamwork.</h1>
          <p>Meet, collaborate and capture what matters.</p>
        </div>
      </section>

      <section className="auth-form-side">
        <div className="auth-form">
          <h1>{signup ? "Create your account" : "Welcome back"}</h1>
          <p>{signup
            ? "Get started with your IntelliMeet workspace."
            : "Sign in to your IntelliMeet workspace."}</p>

          <form onSubmit={e => {
            e.preventDefault();
            void authenticate();
          }}>

            {signup && <>
              <label htmlFor="full-name">Full name</label>
              <input id="full-name" value={name}
                onChange={e => setName(e.target.value)}
                autoComplete="name"
                placeholder="Your full name"
                minLength={2} required/>
            </>}

            <label htmlFor="email">Email address</label>
            <input id="email" type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              autoComplete="email"
              placeholder="you@example.com"
              required/>

            <label htmlFor="password">Password</label>
            <div className="password-field">
              <input id="password"
                type={visible ? "text" : "password"}
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="Enter your password"
                autoComplete={signup ? "new-password" : "current-password"}
                minLength={8} required/>
              <button type="button"
                aria-label={visible ? "Hide password" : "Show password"}
                onClick={() => setVisible(v => !v)}>
                {visible ? <EyeOff size={19}/> : <Eye size={19}/>}
              </button>
            </div>

            {error && <div className="auth-error">{error}</div>}

            <button className="primary auth-submit"
              type="submit" disabled={busy}>
              {busy ? "Please wait..." : signup ? "Create account" : "Sign in"}
              <ArrowRight size={18}/>
            </button>
          </form>

          <div className="auth-switch">
            {signup ? "Already have an account?" : "New to IntelliMeet?"}
            <button onClick={() => {
              setSignup(v => !v);
              setError("");
              setPassword("");
            }}>
              {signup ? "Sign in" : "Create account"}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}



