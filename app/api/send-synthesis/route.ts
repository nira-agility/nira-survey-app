export async function POST(request: Request) {
  const { participantName, participantRole, companyName, niaSynthesis, gotoSynthesis } =
    await request.json();

  const adminEmail = process.env.ADMIN_EMAIL || "nira@agilityplatform.com";
  const resendKey = process.env.RESEND_API_KEY;

  const subject = `Diagnostic Complete: ${participantName} (${companyName})`;

  const body = `STRATEGIC DIAGNOSTIC RESULTS
Participant: ${participantName}${participantRole ? `, ${participantRole}` : ""}
Company: ${companyName}

=== PART 1: STRATEGIC AGILITY SYNTHESIS ===

${niaSynthesis}

=== PART 2: GOTO SURVEY SUMMARY ===

${gotoSynthesis}`;

  if (!resendKey) {
    console.log("No RESEND_API_KEY — synthesis logged to console:\n", body);
    return Response.json({ ok: true, method: "console" });
  }

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: "NIA Diagnostic <onboarding@resend.dev>",
        to: [adminEmail],
        subject,
        text: body,
      }),
    });

    if (!res.ok) {
      const err = await res.text();
      console.error("Resend error:", err);
      return Response.json({ ok: false, error: err }, { status: 500 });
    }

    return Response.json({ ok: true, method: "email" });
  } catch (err) {
    console.error("Send failed:", err);
    return Response.json({ ok: false }, { status: 500 });
  }
}
