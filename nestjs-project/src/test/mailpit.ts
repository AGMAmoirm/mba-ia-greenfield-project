interface MessageSummary {
  ID: string;
  From: { Address: string };
  To: { Address: string }[];
  Subject: string;
}

const mailpitUrl = `http://${process.env.MAIL_HOST ?? 'mailpit'}:8025`;

export async function getMailpitMessages(): Promise<MessageSummary[]> {
  const res = await fetch(`${mailpitUrl}/api/v1/messages`);
  const data = (await res.json()) as { messages: MessageSummary[] };
  return data.messages ?? [];
}

export async function getMailpitMessage(id: string): Promise<{ HTML: string }> {
  const res = await fetch(`${mailpitUrl}/api/v1/message/${id}`);
  const detail: unknown = await res.json();
  if (
    !detail ||
    typeof detail !== 'object' ||
    !('HTML' in detail) ||
    typeof detail.HTML !== 'string'
  ) {
    throw new Error('Mailpit response is missing HTML');
  }
  return { HTML: detail.HTML };
}

export async function clearMailpitMessages(): Promise<void> {
  await fetch(`${mailpitUrl}/api/v1/messages`, { method: 'DELETE' });
}
