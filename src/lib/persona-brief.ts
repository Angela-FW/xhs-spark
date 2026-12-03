/** The words the user typed in persona settings, kept together so generation can read them. */

type PromptPersona = {
  name?: string;
  age?: number;
  gender?: string;
  background?: string;
  stage?: string;
  voice?: string;
  audience?: string;
  trustAnchors?: string[];
  noteTags?: string[];
};

export function clipPrompt(input: string, max: number): string {
  return Array.from(input.trim()).slice(0, max).join("");
}

export function userPersonaPrompt(persona: PromptPersona): string {
  const anchors = (persona.trustAnchors || []).map((item) => item.trim()).filter(Boolean);
  const tags = (persona.noteTags || []).map((item) => item.trim()).filter(Boolean);
  return [
    persona.name ? `人设名：${persona.name}` : "",
    persona.age ? `年龄：${persona.age}` : "",
    persona.gender ? `性别：${persona.gender}` : "",
    persona.background?.trim() ? `背景：${persona.background.trim()}` : "",
    persona.stage?.trim() ? `阶段：${persona.stage.trim()}` : "",
    persona.audience?.trim() ? `读者：${persona.audience.trim()}` : "",
    persona.voice?.trim()
      ? `语气与边界（用户原话，逐句遵守）：\n${persona.voice.trim()}`
      : "",
    anchors.length
      ? `信任锚点（用户原话）：\n${anchors.map((line) => `- ${line}`).join("\n")}`
      : "",
    tags.length ? `话题标签：${tags.join(" ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
