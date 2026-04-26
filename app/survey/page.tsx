"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";

type Phase = "welcome" | "nia" | "transition" | "goto" | "complete";
type Message = { role: "user" | "assistant"; content: string };

function renderMarkdown(text: string): string {
  return text
    .replace(/^### (.+)$/gm, '<h3 class="text-sm font-semibold text-gray-800 mt-3 mb-1">$1</h3>')
    .replace(/^## (.+)$/gm, '<h2 class="text-base font-semibold text-gray-900 mt-4 mb-2">$1</h2>')
    .replace(/^\*\*(.+?)\*\*$/gm, '<p class="text-sm font-semibold text-gray-800 mb-1">$1</p>')
    .replace(/\*\*(.+?)\*\*/g, '<strong class="font-semibold text-gray-900">$1</strong>')
    .replace(/^---$/gm, '<hr class="border-gray-200 my-3"/>')
    .replace(/^\| (.+) \|$/gm, (row) => {
      const cells = row.split("|").filter((c) => c.trim() !== "");
      return "<tr>" + cells.map((c) => `<td class="text-gray-700 border-b border-gray-100 py-1 pr-4 text-sm">${c.trim()}</td>`).join("") + "</tr>";
    })
    .replace(/^- (.+)$/gm, '<li class="text-sm text-gray-700 leading-relaxed">$1</li>')
    .replace(/(<li[^>]*>.*<\/li>\n?)+/g, (list) => `<ul class="list-disc pl-4 mb-2 space-y-1">${list}</ul>`)
    .replace(/(<tr>.*<\/tr>\n?)+/g, (rows) => `<table class="w-full border-collapse mb-3">${rows}</table>`)
    .replace(/\n\n/g, "</p><p class=\"text-sm text-gray-700 leading-relaxed mb-2\">")
    .replace(/\n/g, "<br/>");
}

function SurveyContent() {
  const searchParams = useSearchParams();
  const participantName = searchParams.get("name") || "Participant";
  const participantRole = searchParams.get("role") || "";
  const companyName = searchParams.get("company") || "Your Company";

  const [phase, setPhase] = useState<Phase>("welcome");
  const [niaMessages, setNiaMessages] = useState<Message[]>([]);
  const [gotoMessages, setGotoMessages] = useState<Message[]>([]);
  const [streamingText, setStreamingText] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [input, setInput] = useState("");
  const [niaSynthesis, setNiaSynthesis] = useState("");
  const [gotoSynthesis, setGotoSynthesis] = useState("");
  const [copied, setCopied] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const currentMessages = phase === "goto" ? gotoMessages : niaMessages;

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [niaMessages, gotoMessages, streamingText]);

  function startConversation(currentPhase: "nia" | "goto") {
    const niaOpening: Message = {
      role: "assistant",
      content: `Good to meet you, ${participantName}. I'm NIA.\n\nOver the next 20 minutes or so, we'll have a strategic conversation about ${companyName}. I'll ask you questions about how the organization operates, makes decisions, and responds to market signals. There are no right or wrong answers — I'm interested in your honest perspective.\n\nLet's start here: what is the most significant strategic challenge or opportunity that ${companyName} is facing right now?`,
    };

    const gotoOpening: Message = {
      role: "assistant",
      content: `Thank you for that conversation. We now move to Part 2 — a structured questionnaire covering key organizational dimensions. It should take about 10 to 15 minutes.\n\nAll your answers are confidential. Only aggregate results across all participants will be shared with leadership.\n\nFor each statement in Part 1, please rate your agreement on a scale of 1 to 6:\n1 = Strongly Disagree, 2 = Slightly Disagree, 3 = Disagree, 4 = Slightly Agree, 5 = Agree, 6 = Strongly Agree\n\nPlease think about the **entire company**, not just your own unit.\n\nLet's begin.\n\n**Statement 1:** We have a clear vision for our future.`,
    };

    if (currentPhase === "nia") {
      setNiaMessages([niaOpening]);
    } else {
      setGotoMessages([gotoOpening]);
    }
  }

  async function sendMessage(userMessage: string) {
    if (!userMessage.trim() || isStreaming) return;

    const currentPhase = phase === "goto" ? "goto" : "nia";
    const prevMessages = currentPhase === "goto" ? gotoMessages : niaMessages;
    const newMessages: Message[] = [
      ...prevMessages,
      { role: "user", content: userMessage },
    ];

    if (currentPhase === "goto") {
      setGotoMessages(newMessages);
    } else {
      setNiaMessages(newMessages);
    }

    setInput("");
    setIsStreaming(true);
    setStreamingText("");

    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: newMessages,
        phase: currentPhase,
        participantName,
        participantRole,
        companyName,
      }),
    });

    await readStream(response, newMessages, currentPhase);
  }

  async function readStream(
    response: Response,
    prevMessages: Message[],
    currentPhase: "nia" | "goto"
  ) {
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let fullText = "";

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const chunk = decoder.decode(value, { stream: true });
        const lines = chunk.split("\n");

        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          try {
            const data = JSON.parse(line.slice(6));
            if (data.type === "text") {
              fullText += data.text;
              // Strip completion markers from displayed text
              const displayText = fullText
                .replace("[NIA_COMPLETE]", "")
                .replace("[GOTO_COMPLETE]", "")
                .trim();
              setStreamingText(displayText);
            }
          } catch {
            // skip malformed lines
          }
        }
      }
    } finally {
      setIsStreaming(false);
      setStreamingText("");

      const cleanText = fullText
        .replace("[NIA_COMPLETE]", "")
        .replace("[GOTO_COMPLETE]", "")
        .trim();

      const finalMessages: Message[] = [
        ...prevMessages,
        { role: "assistant", content: cleanText },
      ];

      if (fullText.includes("[NIA_COMPLETE]")) {
        setNiaSynthesis(cleanText);
        setNiaMessages(finalMessages);
        setTimeout(() => setPhase("transition"), 800);
      } else if (fullText.includes("[GOTO_COMPLETE]")) {
        setGotoSynthesis(cleanText);
        setGotoMessages(finalMessages);
        setTimeout(() => setPhase("complete"), 800);
      } else if (currentPhase === "goto") {
        setGotoMessages(finalMessages);
      } else {
        setNiaMessages(finalMessages);
      }
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage(input);
    }
  }

  function copyAll() {
    const combined = `STRATEGIC DIAGNOSTIC RESULTS
Company: ${companyName}
Participant: ${participantName}${participantRole ? `, ${participantRole}` : ""}

=== PART 1: STRATEGIC AGILITY SYNTHESIS ===

${niaSynthesis}

=== PART 2: GOTO SURVEY SUMMARY ===

${gotoSynthesis}`;
    navigator.clipboard.writeText(combined);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  }

  const adminEmail = process.env.NEXT_PUBLIC_ADMIN_EMAIL || "nira@agilityplatform.com";

  // ── WELCOME SCREEN ──
  if (phase === "welcome") {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="max-w-md w-full text-center">
          <div className="mb-8">
            <div className="w-12 h-12 bg-gray-900 rounded-full flex items-center justify-center mx-auto mb-4">
              <span className="text-white text-lg font-semibold">N</span>
            </div>
            <h1 className="text-2xl font-semibold text-gray-900 mb-2">
              Strategic Diagnostic
            </h1>
            <p className="text-gray-500 text-sm">Agility Platform</p>
          </div>

          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6 mb-6 text-left">
            <p className="text-sm text-gray-500 mb-1">Welcome</p>
            <p className="text-lg font-medium text-gray-900 mb-4">
              {participantName}
              {participantRole && (
                <span className="text-gray-500 font-normal text-base">
                  {" "}
                  &mdash; {participantRole}
                </span>
              )}
            </p>
            <div className="space-y-3 text-sm text-gray-600">
              <p>
                You are about to take part in a two-part strategic diagnostic for{" "}
                <span className="font-medium text-gray-900">{companyName}</span>.
              </p>
              <div className="bg-gray-50 rounded-lg p-3 space-y-2">
                <div className="flex items-start gap-2">
                  <span className="w-5 h-5 bg-gray-900 text-white text-xs rounded-full flex items-center justify-center flex-shrink-0 mt-0.5">1</span>
                  <div>
                    <p className="font-medium text-gray-800">Strategic Agility Conversation</p>
                    <p className="text-gray-500 text-xs">~20-25 minutes, open dialogue with NIA</p>
                  </div>
                </div>
                <div className="flex items-start gap-2">
                  <span className="w-5 h-5 bg-gray-900 text-white text-xs rounded-full flex items-center justify-center flex-shrink-0 mt-0.5">2</span>
                  <div>
                    <p className="font-medium text-gray-800">Organization Survey (GOTO)</p>
                    <p className="text-gray-500 text-xs">~10-15 minutes, structured questionnaire</p>
                  </div>
                </div>
              </div>
              <p className="text-xs text-gray-400">
                Your answers are confidential. Only aggregate results will be
                shared with leadership.
              </p>
            </div>
          </div>

          <button
            onClick={() => {
              setPhase("nia");
              startConversation("nia");
            }}
            className="w-full bg-gray-900 text-white py-3 px-6 rounded-xl font-medium hover:bg-gray-800 transition-colors"
          >
            Begin
          </button>
        </div>
      </div>
    );
  }

  // ── TRANSITION SCREEN ──
  if (phase === "transition") {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="max-w-md w-full text-center">
          <div className="w-12 h-12 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <svg className="w-6 h-6 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <h2 className="text-xl font-semibold text-gray-900 mb-2">
            Part 1 Complete
          </h2>
          <p className="text-gray-500 text-sm mb-8">
            Strategic Agility conversation completed. Now continue to Part 2,
            the GOTO Organization Survey.
          </p>
          <button
            onClick={() => {
              setPhase("goto");
              startConversation("goto");
            }}
            className="w-full bg-gray-900 text-white py-3 px-6 rounded-xl font-medium hover:bg-gray-800 transition-colors"
          >
            Continue to Part 2
          </button>
        </div>
      </div>
    );
  }

  // ── COMPLETE SCREEN ──
  if (phase === "complete") {
    return (
      <div className="min-h-screen bg-gray-50 p-6">
        <div className="max-w-2xl mx-auto">
          <div className="text-center mb-8">
            <div className="w-12 h-12 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
              <svg className="w-6 h-6 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <h1 className="text-2xl font-semibold text-gray-900 mb-2">
              Diagnostic Complete
            </h1>
            <p className="text-gray-500 text-sm">
              Thank you, {participantName}. Both parts are done.
            </p>
          </div>

          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6 mb-4">
            <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-1">
              Next Step
            </h2>
            <p className="text-sm text-gray-700 mb-4">
              Please copy your results below and email them to{" "}
              <a href={`mailto:${adminEmail}`} className="text-blue-600 underline">
                {adminEmail}
              </a>
              . Your responses will be aggregated anonymously with other participants.
            </p>
            <button
              onClick={copyAll}
              className="w-full py-2.5 px-4 rounded-lg border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors flex items-center justify-center gap-2"
            >
              {copied ? (
                <>
                  <svg className="w-4 h-4 text-green-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                  </svg>
                  Copied to clipboard
                </>
              ) : (
                <>
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                  </svg>
                  Copy all results
                </>
              )}
            </button>
          </div>

          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6 mb-4">
            <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">
              Part 1: Strategic Agility Synthesis
            </h2>
            <div
              className="text-sm text-gray-700 leading-relaxed"
              dangerouslySetInnerHTML={{ __html: renderMarkdown(niaSynthesis) }}
            />
          </div>

          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
            <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">
              Part 2: GOTO Survey Summary
            </h2>
            <div
              className="text-sm text-gray-700 leading-relaxed"
              dangerouslySetInnerHTML={{ __html: renderMarkdown(gotoSynthesis) }}
            />
          </div>
        </div>
      </div>
    );
  }

  // ── CHAT SCREEN (NIA or GOTO) ──
  const isNIA = phase === "nia";
  const displayMessages = isNIA ? niaMessages : gotoMessages;

  return (
    <div className="h-screen flex flex-col bg-gray-50">
      {/* Header */}
      <div className="bg-white border-b border-gray-100 px-4 py-3 flex items-center justify-between flex-shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 bg-gray-900 rounded-full flex items-center justify-center">
            <span className="text-white text-sm font-semibold">
              {isNIA ? "N" : "G"}
            </span>
          </div>
          <div>
            <p className="text-sm font-medium text-gray-900">
              {isNIA ? "NIA" : "GOTO Survey"}
            </p>
            <p className="text-xs text-gray-400">
              {isNIA ? "Strategic Agility Diagnostic" : "Organization Diagnostic"}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className={`w-2 h-2 rounded-full ${isNIA ? "bg-gray-900" : "bg-gray-300"}`} />
          <div className={`w-2 h-2 rounded-full ${!isNIA ? "bg-gray-900" : "bg-gray-300"}`} />
          <span className="text-xs text-gray-400 ml-1">
            Part {isNIA ? "1" : "2"} of 2
          </span>
        </div>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {displayMessages.map((msg, i) => (
          <div
            key={i}
            className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
          >
            {msg.role === "assistant" && (
              <div className="w-7 h-7 bg-gray-900 rounded-full flex items-center justify-center flex-shrink-0 mr-2 mt-0.5">
                <span className="text-white text-xs font-semibold">
                  {isNIA ? "N" : "G"}
                </span>
              </div>
            )}
            <div
              className={`max-w-[80%] rounded-2xl px-4 py-3 ${
                msg.role === "user"
                  ? "bg-gray-900 text-white text-sm leading-relaxed"
                  : "bg-white border border-gray-100 shadow-sm"
              }`}
            >
              {msg.role === "user" ? (
                <p className="text-sm leading-relaxed">{msg.content}</p>
              ) : (
                <div
                  className="text-sm text-gray-700 leading-relaxed"
                  dangerouslySetInnerHTML={{
                    __html: renderMarkdown(msg.content),
                  }}
                />
              )}
            </div>
          </div>
        ))}

        {/* Streaming message */}
        {isStreaming && streamingText && (
          <div className="flex justify-start">
            <div className="w-7 h-7 bg-gray-900 rounded-full flex items-center justify-center flex-shrink-0 mr-2 mt-0.5">
              <span className="text-white text-xs font-semibold">
                {isNIA ? "N" : "G"}
              </span>
            </div>
            <div className="max-w-[80%] bg-white border border-gray-100 shadow-sm rounded-2xl px-4 py-3">
              <div
                className="text-sm text-gray-700 leading-relaxed"
                dangerouslySetInnerHTML={{
                  __html: renderMarkdown(streamingText),
                }}
              />
              <span className="inline-block w-1 h-4 bg-gray-400 animate-pulse ml-0.5 align-middle" />
            </div>
          </div>
        )}

        {/* Loading dots */}
        {isStreaming && !streamingText && (
          <div className="flex justify-start">
            <div className="w-7 h-7 bg-gray-900 rounded-full flex items-center justify-center flex-shrink-0 mr-2">
              <span className="text-white text-xs font-semibold">
                {isNIA ? "N" : "G"}
              </span>
            </div>
            <div className="bg-white border border-gray-100 shadow-sm rounded-2xl px-4 py-3">
              <div className="flex gap-1">
                <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: "0ms" }} />
                <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: "150ms" }} />
                <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: "300ms" }} />
              </div>
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div className="bg-white border-t border-gray-100 px-4 py-3 flex-shrink-0">
        <div className="flex items-end gap-2 max-w-3xl mx-auto">
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={isStreaming}
            placeholder={isStreaming ? "NIA is responding..." : "Type your response..."}
            rows={1}
            className="flex-1 resize-none rounded-xl border border-gray-200 px-4 py-2.5 text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:border-gray-400 disabled:bg-gray-50 disabled:text-gray-400 transition-colors"
            style={{ maxHeight: "120px", overflowY: "auto" }}
            onInput={(e) => {
              const target = e.target as HTMLTextAreaElement;
              target.style.height = "auto";
              target.style.height = `${Math.min(target.scrollHeight, 120)}px`;
            }}
          />
          <button
            onClick={() => sendMessage(input)}
            disabled={isStreaming || !input.trim()}
            className="w-9 h-9 bg-gray-900 text-white rounded-xl flex items-center justify-center hover:bg-gray-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex-shrink-0"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 12h14M12 5l7 7-7 7" />
            </svg>
          </button>
        </div>
        <p className="text-center text-xs text-gray-400 mt-2">
          Press Enter to send &middot; Shift+Enter for new line
        </p>
      </div>
    </div>
  );
}

export default function SurveyPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen flex items-center justify-center">
        <p className="text-gray-400 text-sm">Loading...</p>
      </div>
    }>
      <SurveyContent />
    </Suspense>
  );
}
