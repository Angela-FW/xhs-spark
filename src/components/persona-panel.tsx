"use client";

import { useEffect, useState } from "react";
import { useAppStore } from "@/components/app-store";
import { useAuth } from "@/components/auth-provider";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { saveCloudState } from "@/lib/cloud-state";
import { createInitialState } from "@/lib/store";
import {
  LAUNCH_PRESETS,
  MAX_CUSTOM_PERSONAS,
  applyEditableFields,
  clonePersona,
  customPersonaCount,
  editableFieldsFromPersona,
  type CreatorPersona,
  type PresetId,
} from "@/lib/persona";
import { Button } from "@/components/ui/button";
import { PERSONA_ART, PersonaStamp } from "@/components/sketchbook-art";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

type Fields = ReturnType<typeof editableFieldsFromPersona>;
type Step = "pick" | "edit";

const REBUILD_HINT =
  "会清空其他周的「待写」选题，只保留已起草/已发布，并重新生成未来四周。确定继续？";

type PendingAction =
  | { kind: "system"; id: PresetId }
  | { kind: "edit"; id: string }
  | { kind: "blank" }
  | { kind: "rebuild" }
  | { kind: "delete"; id: string; label: string }
  | { kind: "reset" };

export function PersonaPanel({ onDone }: { onDone?: () => void }) {
  const {
    state,
    updatePersona,
    applyPersonaAndRebuild,
    applySystemPreset,
    savePersonaToList,
    savePersonaToListAndRebuild,
    removeSavedPersona,
    pickSavedPersona,
    startBlankCustom,
    resetAll,
  } = useAppStore();
  const { user } = useAuth();
  const [step, setStep] = useState<Step>("pick");
  const [draft, setDraft] = useState<CreatorPersona>(() =>
    clonePersona(state.persona),
  );
  const [fields, setFields] = useState<Fields>(() =>
    editableFieldsFromPersona(state.persona),
  );
  const [savedHint, setSavedHint] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingAction | null>(null);

  useEffect(() => {
    setDraft(clonePersona(state.persona));
    setFields(editableFieldsFromPersona(state.persona));
  }, [state.persona]);

  function patchField<K extends keyof Fields>(key: K, value: Fields[K]) {
    setFields((f) => ({ ...f, [key]: value }));
    setSavedHint(null);
  }

  function buildFromFields(base: CreatorPersona = draft): CreatorPersona {
    return applyEditableFields(base, fields);
  }

  function buildCustomPersona(): CreatorPersona {
    return {
      ...buildFromFields(),
      presetId: "custom",
    };
  }

  function goEdit() {
    setSavedHint(null);
    setStep("edit");
  }

  function runSaveAndRebuild() {
    if (state.activeWorkspaceId || draft.presetId === "custom") {
      const next = buildCustomPersona();
      setDraft(next);
      const id = savePersonaToListAndRebuild(next, next.name);
      if (id) onDone?.();
      return;
    }
    const next = buildFromFields();
    setDraft(next);
    applyPersonaAndRebuild(next);
    onDone?.();
  }

  function onConfirmPending() {
    if (!pending) return;
    const action = pending;
    setPending(null);
    if (action.kind === "system") {
      applySystemPreset(action.id);
      onDone?.();
      return;
    }
    if (action.kind === "edit") {
      pickSavedPersona(action.id);
      goEdit();
      return;
    }
    if (action.kind === "blank") {
      startBlankCustom();
      goEdit();
      return;
    }
    if (action.kind === "rebuild") {
      runSaveAndRebuild();
      return;
    }
    if (action.kind === "reset") {
      resetAll();
      if (user) {
        void saveCloudState(user.id, createInitialState()).catch((err) => {
          console.error("cloud reset failed", err);
        });
      }
      setStep("pick");
      setSavedHint(null);
      return;
    }
    removeSavedPersona(action.id);
    setSavedHint(`已删除「${action.label}」`);
    setStep("pick");
  }

  function onPickSystem(id: PresetId) {
    const existing = state.workspaces.find((w) => w.persona.presetId === id);
    if (existing) {
      if (existing.id !== state.activeWorkspaceId) {
        pickSavedPersona(existing.id);
      }
      onDone?.();
      return;
    }
    setPending({ kind: "system", id });
  }

  function onPickSaved(id: string) {
    if (state.activeWorkspaceId !== id) {
      pickSavedPersona(id);
    }
    onDone?.();
  }

  function onEditSaved(id: string) {
    if (state.activeWorkspaceId === id) {
      goEdit();
      return;
    }
    setPending({ kind: "edit", id });
  }

  function onStartBlank() {
    if (customPersonaCount(state.workspaces) >= MAX_CUSTOM_PERSONAS) {
      setSavedHint(`自定义人设最多 ${MAX_CUSTOM_PERSONAS} 个，请先删除一个再新建`);
      return;
    }
    setPending({ kind: "blank" });
  }

  const availableLaunchPresets = LAUNCH_PRESETS.filter(
    (p) => !state.workspaces.some((w) => w.persona.presetId === p.id),
  );
  const customCount = customPersonaCount(state.workspaces);
  const customFull = customCount >= MAX_CUSTOM_PERSONAS;

  function onSave() {
    if (state.activeWorkspaceId || draft.presetId === "custom") {
      const next = buildCustomPersona();
      setDraft(next);
      const id = savePersonaToList(next, next.name);
      if (id) setSavedHint(`已保存人设「${next.name}」`);
      return;
    }
    const next = buildFromFields();
    setDraft(next);
    updatePersona(next);
    setSavedHint("已保存当前人设修改");
  }

  const dialog =
    pending?.kind === "delete"
      ? {
          title: "删除人设",
          message: `删除人设「${pending.label}」？此操作不可恢复。`,
          confirmLabel: "删除",
          danger: true,
        }
      : pending?.kind === "reset"
        ? {
            title: "重新起号",
            message:
              "将清空当前账号在本机与云端的规划，回到选人设引导。已保存的人设笔记都会删除。",
            confirmLabel: "清空并重新起号",
            danger: true,
          }
      : pending
        ? {
            title:
              pending.kind === "system"
                ? "选用起号方向"
                : pending.kind === "edit"
                  ? "配置人设"
                  : pending.kind === "blank"
                    ? "新建自定义人设"
                    : "保存并重算选题",
            message:
              pending.kind === "rebuild"
                ? REBUILD_HINT
                : pending.kind === "blank"
                  ? "将新建一套自定义人设，并进入填写页。"
                  : pending.kind === "edit"
                    ? "将切换到该人设并打开配置页。其他人设内容不会丢。"
                    : "将新建该人设的独立笔记库，并生成未来四周路线。其他人设内容不会丢。",
            confirmLabel: "继续",
            danger: false,
          }
        : null;

  const currentLabel =
    state.workspaces.find((w) => w.id === state.activeWorkspaceId)?.label ||
    draft.name ||
    "当前人设";

  if (step === "pick") {
    return (
      <div className="space-y-5">
        <ConfirmDialog
          open={Boolean(dialog)}
          title={dialog?.title ?? ""}
          message={dialog?.message ?? ""}
          confirmLabel={dialog?.confirmLabel}
          danger={dialog?.danger}
          onConfirm={onConfirmPending}
          onCancel={() => setPending(null)}
        />

        <button
          type="button"
          onClick={onStartBlank}
          disabled={customFull}
          className="choice-tile w-full rounded-2xl px-4 py-4 text-left disabled:cursor-not-allowed disabled:opacity-50"
        >
          <p className="font-medium text-[var(--ink)]">+ 自定义人设</p>
          <p className="mt-1 text-xs leading-5 text-[var(--ink-soft)]">
            {customFull
              ? `最多 ${MAX_CUSTOM_PERSONAS} 个，请先删除一个再新建`
              : `从空白开始填写，最多 ${MAX_CUSTOM_PERSONAS} 个`}
          </p>
        </button>

        <div>
          <h3 className="font-display text-lg text-[var(--ink)]">选一个人设</h3>
          <p className="mt-1 text-sm text-[var(--ink-soft)]">
            {user
              ? "点人设可切换；点「设置」再改配置。登录后会同步到账号。"
              : "点人设可切换；点「设置」再改配置。未登录保存在本机，清缓存会丢。"}
            自定义人设最多 {MAX_CUSTOM_PERSONAS} 个。
          </p>
        </div>

        {state.workspaces.length > 0 ? (
          <div>
            <p className="mb-2 text-xs font-medium text-[var(--ink-soft)]">
              {user ? "账号里的人设" : "本机已有人设（未登录，未进账号）"}
            </p>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {state.workspaces.map((s) => {
                const active = state.activeWorkspaceId === s.id;
                return (
                  <li key={s.id}>
                    <div
                      className={`choice-tile flex h-full flex-col rounded-2xl px-4 py-4 ${
                        active ? "border-[var(--coral)]" : ""
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onPickSaved(s.id)}
                        className="flex flex-1 items-center gap-3 text-left"
                      >
                        <PersonaStamp
                          presetId={s.persona.presetId}
                          size="md"
                          tape={active}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium text-[var(--ink)]">
                            {s.label}
                          </span>
                          <span className="mt-1 block text-xs text-[var(--ink-soft)]">
                            {active ? "当前使用" : "点击切换"}
                          </span>
                        </span>
                      </button>
                      <div className="mt-3 flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          className="text-xs font-medium text-[var(--coral)] hover:text-[var(--coral-deep)]"
                          onClick={() => onEditSaved(s.id)}
                        >
                          设置
                        </button>
                        <button
                          type="button"
                          className="text-xs text-[var(--ink-soft)] hover:text-[var(--ink)]"
                          onClick={() =>
                            setPending({
                              kind: "delete",
                              id: s.id,
                              label: s.label,
                            })
                          }
                        >
                          删除
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}

        {availableLaunchPresets.length > 0 ? (
          <div>
            <p className="mb-2 text-xs font-medium text-[var(--ink-soft)]">
              起号方向
            </p>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {availableLaunchPresets.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => onPickSystem(p.id)}
                    className="choice-tile flex h-full w-full flex-col overflow-hidden rounded-2xl text-center"
                  >
                    {PERSONA_ART[p.id] ? (
                      <img src={PERSONA_ART[p.id]} alt="" className="persona-art" />
                    ) : null}
                    <span className="px-3 pb-3.5 pt-2.5">
                      <span className="block text-sm font-medium text-[var(--ink)]">
                        {p.label}
                      </span>
                      <span className="mt-1 block text-xs leading-5 text-[var(--ink-soft)]">
                        {p.blurb}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <button
          type="button"
          className="text-sm text-[var(--ink-soft)] underline-offset-2 hover:text-[var(--ink)] hover:underline"
          onClick={() => setPending({ kind: "reset" })}
        >
          清空规划，重新起号
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <ConfirmDialog
        open={Boolean(dialog)}
        title={dialog?.title ?? ""}
        message={dialog?.message ?? ""}
        confirmLabel={dialog?.confirmLabel}
        danger={dialog?.danger}
        onConfirm={onConfirmPending}
        onCancel={() => setPending(null)}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3.5">
          <PersonaStamp presetId={draft.presetId} size="lg" tape />
          <div>
            <button
              type="button"
              className="text-sm text-[var(--ink-soft)] hover:text-[var(--ink)]"
              onClick={() => {
                setSavedHint(null);
                setStep("pick");
              }}
            >
              ← 返回选人设
            </button>
            <h3 className="font-display mt-1 text-lg text-[var(--ink)]">
              <span className="ink-underline">配置「{currentLabel}」</span>
            </h3>
            <p className="mt-1 text-sm text-[var(--ink-soft)]">
              改完点保存即可；若要按新人设重排待写选题，用「保存并重算」。
            </p>
          </div>
        </div>
      </div>

      <div className="studio-shell rounded-2xl p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="persona-name">账号人设名</Label>
            <Input
              id="persona-name"
              value={fields.name}
              onChange={(e) => patchField("name", e.target.value)}
              placeholder="如：家居博主"
              className="paper-field"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="persona-age">年龄</Label>
            <Input
              id="persona-age"
              type="number"
              min={16}
              max={80}
              value={fields.age}
              onChange={(e) => patchField("age", Number(e.target.value) || 0)}
              className="paper-field"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="persona-gender">性别（可选）</Label>
            <Input
              id="persona-gender"
              value={fields.gender}
              onChange={(e) => patchField("gender", e.target.value)}
              placeholder="如：女"
              className="paper-field"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="persona-bg">背景标签</Label>
            <Input
              id="persona-bg"
              value={fields.background}
              onChange={(e) => patchField("background", e.target.value)}
              placeholder="如：租房改造 / 小户型"
              className="paper-field"
            />
          </div>
        </div>

        <div className="mt-4 space-y-2">
          <Label htmlFor="persona-stage">当前阶段</Label>
          <Input
            id="persona-stage"
            value={fields.stage}
            onChange={(e) => patchField("stage", e.target.value)}
            className="paper-field"
          />
        </div>
        <div className="mt-4 space-y-2">
          <Label htmlFor="persona-audience">目标读者</Label>
          <Input
            id="persona-audience"
            value={fields.audience}
            onChange={(e) => patchField("audience", e.target.value)}
            className="paper-field"
          />
        </div>
        <div className="mt-4 space-y-2">
          <Label htmlFor="persona-voice">语气与边界</Label>
          <p className="text-xs leading-5 text-[var(--ink-soft)]">
            生成选题和正文时会整段读这里，再套这个人设的起号栏目。你改了语气、锚点或标签，待写会跟着改；已发布笔记的调性也会写回这里。
          </p>
          <Textarea
            id="persona-voice"
            value={fields.voice}
            onChange={(e) => patchField("voice", e.target.value)}
            className="min-h-24 rounded-2xl border-[var(--line)] bg-[#fffdfb]"
          />
        </div>
        <div className="mt-4 space-y-2">
          <Label htmlFor="persona-trust">信任锚点（每行一条）</Label>
          <Textarea
            id="persona-trust"
            value={fields.trustAnchorsText}
            onChange={(e) => patchField("trustAnchorsText", e.target.value)}
            className="min-h-28 rounded-2xl border-[var(--line)] bg-[#fffdfb]"
          />
        </div>
        <div className="mt-4 space-y-2">
          <Label htmlFor="persona-tags">默认话题标签</Label>
          <Textarea
            id="persona-tags"
            value={fields.noteTagsText}
            onChange={(e) => patchField("noteTagsText", e.target.value)}
            className="min-h-16 rounded-2xl border-[var(--line)] bg-[#fffdfb]"
            placeholder="#家居 #租房改造 #小户型收纳"
          />
        </div>

        <div className="mt-5 flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-10 rounded-full border-[var(--ink)]/20 bg-white/70 px-5"
            onClick={onSave}
          >
            保存
          </Button>
          <Button
            type="button"
            className="h-10 rounded-full bg-[var(--coral)] px-5 text-white hover:bg-[var(--coral-deep)]"
            onClick={() => setPending({ kind: "rebuild" })}
          >
            保存并重算
          </Button>
        </div>
        {savedHint ? (
          <p className="mt-3 text-sm text-[var(--ink-soft)]">{savedHint}</p>
        ) : null}
      </div>
    </div>
  );
}
