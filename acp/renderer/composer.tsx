import React from "react";
import { ActionIcon, Badge, Box, Button, CloseButton, Group, Paper, Popover, Stack, Text, Textarea, UnstyledButton } from "@mantine/core";
import * as AcpSDK from "@agentclientprotocol/sdk/unstable";

import { acpEvents } from "envim/shared/common/events";
import { IAcpSession, IAcpStatus } from "envim/shared/common/types/acp";

import { fuzzySearch } from "envim/shared/renderer/fuzzy";
import { uiIcons } from "envim/shared/renderer/icons";
import { useWorkspace } from "envim/shared/renderer/workspace";

import { MenuComponent, SubMenuComponent, MenuItemComponent } from "envim/shared/renderer/menu";
import { canSendPrompt, canSuggestCommands, isBusy, isQueueable } from "envim/acp/renderer/status";

export interface ComposerState {
  input: string;
  promptContext?: { label: string; value: string; skill?: string };
  files: string[];
  attachments: Extract<AcpSDK.ContentBlock, { type: "image" | "resource" }>[];
}

export interface SuggestionState {
  index: number;
  dismissed: boolean;
}

interface Props {
  status: IAcpStatus;
  session: IAcpSession | null;
  state: ComposerState;
  setState: (change: (state: ComposerState) => Partial<ComposerState>) => void;
  suggestion: SuggestionState;
  setSuggestion: React.Dispatch<React.SetStateAction<SuggestionState>>;
  textarea: React.RefObject<HTMLTextAreaElement | null>;
  focused: boolean;
  onLeave: () => void;
  onCancel: () => void;
}

export function chipProps(active: boolean) {
  return {
    variant: active ? "light" : "default",
    size: "compact-xs",
    fw: 400,
    style: { fontSize: "inherit", height: "var(--envim-control-size)", flexShrink: 0 },
  } as const;
}

function getConfigValueName(config: AcpSDK.SessionConfigOption) {
  if (config.type !== "select") return "";

  const options = config.options.flatMap(option => "group" in option ? option.options : [option]);

  return options.find(option => option.value === config.currentValue)?.name || "";
}

function isSkill(command: AcpSDK.AvailableCommand) {
  return (command as { type?: string }).type === "skill";
}

export function ComposerComponent({ status, session, state, setState, suggestion, setSuggestion, textarea, focused, onLeave, onCancel }: Props) {
  const { emit } = useWorkspace();
  const suggestionsId = React.useId();
  const hasPrompt = !!(state.input.trim() || state.promptContext || state.files.length || state.attachments.length);
  const commandPrefix = state.input.match(/^\/(\S*)$/)?.[1];
  const commandSuggestions = commandPrefix !== undefined && !state.promptContext && canSuggestCommands(status)
    ? fuzzySearch(session?.commands ?? [], commandPrefix)
    : [];
  const showCommandSuggestions = focused && !suggestion.dismissed && commandSuggestions.length > 0;
  const selectedSuggestion = Math.min(suggestion.index, commandSuggestions.length - 1);

  function selectCommandSuggestion(command: AcpSDK.AvailableCommand) {
    const promptContext = isSkill(command)
      ? { label: `skill: ${command.name}`, value: "", skill: command.name }
      : { label: `/${command.name}`, value: `/${command.name}` };
    setState(() => ({ input: "", promptContext }));
    setSuggestion(suggestion => ({ ...suggestion, index: 0 }));
  }

  function onInputKeyDown(e: React.KeyboardEvent) {
    if (e.nativeEvent.isComposing) return;

    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      return onInputConfirm();
    }
    if (showCommandSuggestions && ["ArrowDown", "ArrowUp", "Enter", "Escape"].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();

      if (e.key === "Escape") {
        setSuggestion(suggestion => ({ ...suggestion, dismissed: true }));
      } else if (e.key === "Enter") {
        selectCommandSuggestion(commandSuggestions[selectedSuggestion]);
      } else {
        const step = e.key === "ArrowDown" ? 1 : -1;
        const next = (selectedSuggestion + step + commandSuggestions.length) % commandSuggestions.length;
        setSuggestion(suggestion => ({ ...suggestion, index: next }));
        document.getElementById(`${suggestionsId}-${next}`)?.scrollIntoView({ block: "nearest" });
      }
      return;
    }

    if (e.key === "Escape") {
      e.preventDefault();
      onLeave();
    }
  }

  function onAcpSessionConfig(configId: string, value: string | boolean) {
    isBusy(status) || emit.send(acpEvents.request.configSet, configId, value);
  }

  function onFileRemove(file: string) {
    setState(state => ({ files: state.files.filter(f => f !== file) }));
  }

  function onAttachmentRemove(index: number) {
    setState(state => ({ attachments: state.attachments.filter((_, i) => i !== index) }));
  }

  function onPaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(e.clipboardData.files);

    if (!files.length) return;

    e.preventDefault();

    const readBase64 = (file: File) => new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error);
      reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]+,/, ""));
      reader.readAsDataURL(file);
    });

    Promise.all(files.map(async (file): Promise<ComposerState["attachments"][number]> => {
      if (file.type.startsWith("image/")) {
        return { type: "image", data: await readBase64(file), mimeType: file.type };
      }

      const uri = `file:///${encodeURIComponent(file.name)}`;

      try {
        const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
        return { type: "resource", resource: { uri, mimeType: file.type || "text/plain", text } };
      } catch {
        return { type: "resource", resource: { uri, mimeType: file.type || "application/octet-stream", blob: await readBase64(file) } };
      }
    })).then(attachments => setState(state => ({ attachments: [...state.attachments, ...attachments] })));
  }

  function onInputConfirm() {
    if (!hasPrompt || !canSendPrompt(status)) return;

    const prompt = [state.promptContext?.value, state.input.trim()].filter(Boolean).join(" ");

    emit.send(acpEvents.request.promptSend, status.sessionId!, prompt, state.files, state.attachments, state.promptContext?.skill);
    setState(() => ({ input: "", files: [], attachments: [], promptContext: undefined }));
  }

  function renderConfigOption(config: AcpSDK.SessionConfigOption) {
    switch (config.type) {
      case "boolean":
        return (
          <Button key={config.id} {...chipProps(config.currentValue)} title={config.name} leftSection={config.currentValue ? <i>{uiIcons.accept}</i> : undefined}
            onClick={() => onAcpSessionConfig(config.id, !config.currentValue)}
          >
            {config.name}
          </Button>
        );
      case "select":
        const renderConfigSelectOption = (option: AcpSDK.SessionConfigSelectOption) => (
          <MenuItemComponent key={option.value} active={config.currentValue === option.value} title={option.description || ""} onClick={() => onAcpSessionConfig(config.id, option.value)}>
            {option.name}
          </MenuItemComponent>
        );
        return (
          <MenuComponent key={config.id} label={() => <Button {...chipProps(false)} title={config.name} rightSection={<span style={{ opacity: .6 }}>▾</span>}>{getConfigValueName(config) || config.name}</Button>}>
            {config.options.map(option => "group" in option
              ? <SubMenuComponent key={option.group} label={option.name}>{option.options.map(renderConfigSelectOption)}</SubMenuComponent>
              : renderConfigSelectOption(option))
            }
          </MenuComponent>
        );
      default:
        return null;
    }
  }

  return (
    <Paper withBorder radius="md" p={6} className="acp-composer">
      {(state.promptContext || state.files.length > 0 || state.attachments.length > 0) && (
        <Group gap={4} mb={4}>
          {state.promptContext && (
            <Badge variant="light" color="violet" tt="none" rightSection={<CloseButton onClick={() => setState(() => ({ promptContext: undefined }))} />}>{state.promptContext.label}</Badge>
          )}
          {state.files.map(file => (
            <Badge key={file} variant="light" color="gray" tt="none" title={file} leftSection={<i></i>}
              rightSection={<CloseButton onClick={() => onFileRemove(file)} />}
            >{file.replace(/.*\//, "")}</Badge>
          ))}
          {state.attachments.map((attachment, index) => attachment.type === "image" ? (
            <Badge key={index} variant="light" color="gray" tt="none" h="auto" p={2}
              rightSection={<CloseButton onClick={() => onAttachmentRemove(index)} />}
            ><img src={`data:${attachment.mimeType};base64,${attachment.data}`} style={{ height: 32, display: "block" }} /></Badge>
          ) : (
            <Badge key={index} variant="light" color="gray" tt="none" leftSection={<i></i>}
              rightSection={<CloseButton onClick={() => onAttachmentRemove(index)} />}
            >{decodeURIComponent(attachment.resource.uri.replace(/.*\//, ""))}</Badge>
          ))}
        </Group>
      )}
      <Popover opened={showCommandSuggestions} position="top-start" width="target" closeOnClickOutside={false} closeOnEscape={false}>
        <Popover.Target>
          <Box>
            <Textarea
              ref={textarea}
              variant="unstyled"
              size="xs"
              styles={{ input: { fontSize: "inherit" } }}
              placeholder="Type your message"
              value={state.input}
              onChange={e => {
                const input = e.currentTarget.value;
                setState(() => ({ input }));
                setSuggestion({ index: 0, dismissed: false });
              }}
              onFocus={() => setSuggestion(suggestion => ({ ...suggestion, dismissed: false }))}
              aria-autocomplete="list"
              aria-controls={showCommandSuggestions ? suggestionsId : undefined}
              aria-activedescendant={showCommandSuggestions ? `${suggestionsId}-${selectedSuggestion}` : undefined}
              onKeyDown={onInputKeyDown}
              onPaste={onPaste}
              autosize
              minRows={3}
              maxRows={12}
            />
          </Box>
        </Popover.Target>
        <Popover.Dropdown p={4}>
          <Stack id={suggestionsId} role="listbox" aria-label="Slash commands" gap={2} mah={200} style={{ overflowY: "auto" }}>
            {commandSuggestions.map((command, index) => (
              <UnstyledButton key={command.name} id={`${suggestionsId}-${index}`} role="option" aria-selected={index === selectedSuggestion}
                tabIndex={-1} px={8} py={4}
                style={{
                  flexShrink: 0, borderRadius: "var(--mantine-radius-sm)", overflowWrap: "anywhere",
                  background: index === selectedSuggestion ? "var(--mantine-primary-color-light)" : undefined,
                }}
                onMouseDown={event => event.preventDefault()} onClick={() => selectCommandSuggestion(command)}
              >
                <Text size="xs" fw={500}>{isSkill(command) ? command.name : `/${command.name}`}{isSkill(command) && <Text span size="xs" c="dimmed"> skill</Text>}</Text>
                {command.description && <Text size="xs" c="dimmed">{command.description}</Text>}
              </UnstyledButton>
            ))}
          </Stack>
        </Popover.Dropdown>
      </Popover>
      <Group gap={4} wrap="nowrap" align="flex-end">
        <Group gap={4} style={{ flex: 1, minWidth: 0 }}>
          {(session ? session.configOptions : status.sessionOptions)?.map(renderConfigOption)}
        </Group>
        <Group gap={6} wrap="nowrap" style={{ flexShrink: 0 }}>
          {isBusy(status) && !(isQueueable(status) && hasPrompt) ? (
            <ActionIcon variant="light" color="red" title="Cancel" onClick={onCancel}>
              <i>{uiIcons.stop}</i>
            </ActionIcon>
          ) : (
            <ActionIcon variant="filled" title="Send" onClick={onInputConfirm}><i>󰒊</i></ActionIcon>
          )}
        </Group>
      </Group>
    </Paper>
  );
}
