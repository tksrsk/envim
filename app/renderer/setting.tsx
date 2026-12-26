import React from "react";
import { Box, Button, Group, Paper, Radio, ScrollArea, SegmentedControl, SimpleGrid, Slider, Stack, Text, TextInput, Title } from "@mantine/core";

import { presetKey, presetLabels } from "envim/shared/common/connectionuri";
import { ISetting } from "envim/shared/common/setting";

import { useApp } from "envim/shared/renderer/appcontext";

const envimIconUrl = new URL("../../assets/envim-icon.png", import.meta.url).href;

interface Props {
  width: number;
  height: number;
}

type States = Partial<Pick<ISetting, "type" | "path" | "font" | "opacity">>;

const connectionLabels = [
  { value: "command", label: "Command" },
  { value: "address", label: "Server" },
  { value: "docker", label: "Docker" },
  { value: "ssh", label: "SSH" },
];

export function SettingComponent (props: Props) {
  const { setting: saved, connect } = useApp();
  const [state, setState] = React.useState<States>({});
  const setting = { ...saved, ...state };
  const labels = presetLabels(Object.keys(setting.presets));

  function onConnectionChange (type: ISetting["type"], path: string) {
    const { font, opacity } = saved.presets[presetKey(type, path)] ?? setting;

    setState({ type, path, font, opacity });
  }

  function onFontChange (font: Partial<ISetting["font"]>) {
    setState(state => ({ ...state, font: { ...setting.font, ...font } }));
  }

  function onPresetSelect(key: string) {
    onConnectionChange(saved.presets[key].type, saved.presets[key].path);
  }

  function onSubmit (e: React.FormEvent) {
    const { font } = setting;

    e.stopPropagation();
    e.preventDefault();

    connect({
      ...setting,
      font: { size: font.size, width: Math.floor(font.size * 0.6), height: font.size + font.lspace, lspace: font.lspace, scale: Math.ceil(window.devicePixelRatio) },
    }, setting.bookmarks.find(({ selected }) => selected)?.path);
  }

  function renderSection(title: string, description: string, children: React.ReactNode, span = 1) {
    return (
      <Paper withBorder radius="md" p="lg" style={{ gridColumn: `span ${span}` }}>
        <Title order={2} size="h4">{title}</Title>
        <Text size="sm" c="dimmed" mb="md">{description}</Text>
        {children}
      </Paper>
    );
  }

  function renderSlider(label: string, value: number, unit: string, min: number, max: number, onChange: (value: number) => void) {
    return (
      <Box mb="md">
        <Group justify="space-between" mb={4}>
          <Text size="sm" fw={500}>{label}</Text>
          <Text size="sm" c="dimmed">{value}{unit}</Text>
        </Group>
        <Slider min={min} max={max} value={value} onChange={onChange} label={null} />
      </Box>
    );
  }

  return (
    <ScrollArea style={props}>
      <Box pos="fixed" inset={0} bg="var(--mantine-color-body)" style={{ zIndex: -1, pointerEvents: "none", opacity: (100 - setting.opacity) / 100 }} />
      <form style={{ maxWidth: 880, margin: "0 auto", padding: "48px 28px 28px" }} onSubmit={onSubmit}>
        <Group gap={18} mb={28} wrap="nowrap">
          <img src={envimIconUrl} alt="" width={56} height={56} draggable={false} />
          <div>
            <Text size="xs" fw={600} c="blue" style={{ letterSpacing: ".16em" }}>YOUR NEOVIM WORKSPACE</Text>
            <Title order={1} size={27}>Welcome to Envim</Title>
          </div>
        </Group>

        <SimpleGrid cols={2} spacing="md">
          {renderSection("Connection", "Choose how to connect to Neovim.", <Stack>
            <SegmentedControl data={connectionLabels} value={setting.type} onChange={type => onConnectionChange(type as ISetting["type"], setting.path)} style={{ alignSelf: "flex-start" }} />
            <TextInput label="Neovim path" value={setting.path} onChange={e => onConnectionChange(setting.type, e.currentTarget.value)} autoFocus spellCheck={false} />
          </Stack>, 2)}

          {renderSection("Appearance", "Fine-tune your editor’s reading comfort.", <>
            {renderSlider("Font size", setting.font.size, "px", 5, 20, size => onFontChange({ size }))}
            {renderSlider("Line spacing", setting.font.lspace, "px", 0, 10, lspace => onFontChange({ lspace }))}
            <Paper bg="var(--mantine-color-default)" p="sm" mb="md">
              <Text size="xs" c="dimmed" mb={8} style={{ letterSpacing: ".12em" }}>PREVIEW</Text>
              <div style={{ fontFamily: "var(--mantine-font-family-monospace)", overflowWrap: "anywhere", fontSize: setting.font.size, lineHeight: `${setting.font.size + setting.font.lspace}px` }}>
                The quick brown fox<br />
                jumps over the lazy dog.
              </div>
            </Paper>
            {renderSlider("Transparency", setting.opacity, "%", 0, 50, opacity => setState(state => ({ ...state, opacity })))}
          </>)}

          {renderSection("Presets", "Reuse a saved connection setup.", <ScrollArea.Autosize mah={180}>
            {Object.keys(setting.presets).length === 0 && <Text size="sm" c="dimmed">No saved presets yet.</Text>}
            <Radio.Group value={presetKey(setting.type, setting.path)} onChange={onPresetSelect}>
              <Stack gap="xs">
                {Object.keys(setting.presets).map(key => <Radio key={key} value={key} label={labels[key]} />)}
              </Stack>
            </Radio.Group>
          </ScrollArea.Autosize>)}
        </SimpleGrid>

        <Group pt={20} pb={4}>
          <Text size="xs" c="dimmed">Ready when you are.</Text>
          <Box style={{ flexGrow: 1 }} />
          <Button type="submit">Start Envim</Button>
        </Group>
      </form>
    </ScrollArea>
  );
}
