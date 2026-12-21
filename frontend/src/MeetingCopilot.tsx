import { API_BASE } from "./deploymentConfig";
import { useState } from "react";
import { Sparkles, RefreshCw, NotebookPen } from "lucide-react";

type Mode = "summary" | "minutes" | "actions" | "ask";

type Props = {
    transcripts: { name: string; text: string }[];
    notes: string;
    canSave: boolean;
    onSave: (text: string) => void;
};

export default function MeetingCopilot({
    transcripts, notes, canSave, onSave
}: Props) {
    const collect = () =>
        [
            transcripts.map(t => `${t.name}: ${t.text}`).join("\n"),
            notes ? `Meeting notes:\n${notes}` : ""
        ].filter(Boolean).join("\n\n");

    const [source, setSource] = useState(collect);
    const [mode, setMode] = useState<Mode>("summary");
    const [question, setQuestion] = useState("");
    const [consent, setConsent] = useState(false);
    const [loading, setLoading] = useState(false);
    const [result, setResult] = useState("");
    const [error, setError] = useState("");
    const [saved, setSaved] = useState(false);

    async function generate() {
        setLoading(true);
        setError("");
        setResult("");
        setSaved(false);

        try {
            const token = sessionStorage.getItem("intellimeet_session");

            const base = (
                import.meta.env.VITE_API_URL ||
                API_BASE
            ).replace(/\/+$/, "");

            const response = await fetch(`${base}/api/ai/copilot`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${token || ""}`
                },
                body: JSON.stringify({
                    mode,
                    transcript: source,
                    notes: "",
                    question,
                    consent
                })
            });

            const data = await response.json();

            if (!response.ok) {
                throw new Error(
                    typeof data.detail === "string"
                    ? data.detail
                    : "AI request failed"
                );
            }

            setResult(data.text);
        } catch (e) {
            setError(e instanceof Error ? e.message : "AI unavailable");
        } finally {
            setLoading(false);
        }
    }

    function save() {
        const addition = "\n\nAI Copilot\n" + result;

        if (notes.length + addition.length > 30000) {
            setError("Meeting notes storage limit reached.");
            return;
        }

        onSave(addition);
        setSaved(true);
    }

    return <div className="ai-copilot">

        <div className="ai-intro">
            <Sparkles size={26}/>
            <h3>Meeting intelligence</h3>
            <p>Turn your discussions into useful insights.</p>
        </div>

        <div className="ai-modes">
            {([
                ["summary", "Summary"],
                ["minutes", "Minutes"],
                ["actions", "Action items"],
                ["ask", "Ask AI"]
            ] as [Mode, string][]).map(([value, label]) =>
                <button
                    key={value}
                    disabled={loading}
                    className={mode === value ? "active" : ""}
                    onClick={() => setMode(value)}>
                    {label}
                </button>
            )}
        </div>

        <div className="ai-source-heading">
            <label>Content for AI</label>
            <button disabled={loading} onClick={() => {
                setSource(collect());
                setConsent(false);
            }}>
                <RefreshCw size={14}/> Refresh
            </button>
        </div>

        <textarea
            className="ai-source"
            value={source}
            disabled={loading}
            onChange={e => {
                setSource(e.target.value);
                setConsent(false);
            }}
            placeholder="Start transcription or write meeting notes first."
        />

        <small>{source.length} / 12000 characters</small>

        {mode === "ask" && <textarea
            className="ai-question"
            value={question}
            maxLength={1000}
            disabled={loading}
            onChange={e => setQuestion(e.target.value)}
            placeholder="What did we decide about the project?"
        />}

        <label className="ai-consent">
            <input type="checkbox"
                checked={consent}
                disabled={loading}
                onChange={e => setConsent(e.target.checked)}/>
            I have permission to send this content to the external AI provider.
        </label>

        <button
            className="ai-generate"
            disabled={
                loading || !consent || !source.trim() ||
                source.length > 12000 ||
                (mode === "ask" && !question.trim())
            }
            onClick={generate}>
            <Sparkles size={18}/>
            {loading ? "Thinking..." : "Generate with AI"}
        </button>

        {error && <p className="transcription-error">{error}</p>}

        {result && <div className="ai-result">
            <strong>AI Response</strong>
            <div>{result}</div>
            <button className="ai-save"
                disabled={!canSave || saved}
                onClick={save}>
                <NotebookPen size={17}/>
                {saved ? "Added to notes" : "Save to meeting notes"}
            </button>
        </div>}
    </div>;
}

