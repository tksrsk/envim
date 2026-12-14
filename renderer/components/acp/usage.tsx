import React from "react";
import { Badge, Box, Button, Group, Paper, Progress, Stack, Text } from "@mantine/core";
import type * as AcpSDK from "@agentclientprotocol/sdk/unstable";

import { IAcpStatus } from "common/interface";

type Quota = NonNullable<IAcpStatus["quota"]>;

const DAY = 24 * 3600e3;

function meterColor(meter: AcpSDK.QuotaMeter) {
  const used = meter.usedPercent ?? 0;
  return meter.status === "exceeded" || used >= 100 ? "red" : meter.status === "warning" || used >= 85 ? "yellow" : "green";
}

function contextColor(ratio: number) {
  return ratio < 0.6 ? "green" : ratio < 0.85 ? "yellow" : "red";
}

function formatTime(time: string | number) {
  const date = new Date(time);
  const clock = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return date.getTime() - Date.now() < DAY ? clock : `${date.toLocaleDateString([], { weekday: "short", month: "numeric", day: "numeric" })} ${clock}`;
}

function formatShortTime(time: string) {
  const date = new Date(time);
  return date.getTime() - Date.now() < DAY
    ? date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString([], { month: "numeric", day: "numeric" });
}

function formatAmount(value: number, unit?: string | null) {
  return unit === "USD" ? `$${value.toFixed(2)}` : `${value.toLocaleString()}${unit ? ` ${unit}` : ""}`;
}

function busiestMeter(quota?: Quota) {
  return quota?.pools.flatMap(pool => pool.meters).filter(meter => meter.usedPercent != null)
    .reduce<AcpSDK.QuotaMeter | undefined>((a, b) => !a || b.usedPercent! > a.usedPercent! ? b : a, undefined);
}

export function quotaResetLabel(resetsAt?: string | null) {
  return resetsAt && new Date(resetsAt).getTime() > Date.now() ? `Resets ${formatTime(resetsAt)}` : undefined;
}

export function quotaLimit(quota?: Quota) {
  const pool = quota?.pools.find(pool => pool.state === "exhausted");
  if (!pool) return;
  const meter = pool.meters.find(meter => meter.status === "exceeded") ?? pool.meters.find(meter => meter.resetsAt);
  if (meter?.resetsAt && new Date(meter.resetsAt).getTime() <= Date.now()) return;
  return { pool, meter };
}

export function hasUsage(usage?: AcpSDK.UsageUpdate, quota?: Quota) {
  return !!usage || !!busiestMeter(quota);
}

function Rings({ rings }: { rings: { value: number; color: string }[] }) {
  const size = 18;
  const thickness = rings.length > 1 ? 2.5 : 3;
  return (
    <svg width="1.3em" height="1.3em" viewBox={`0 0 ${size} ${size}`} style={{ transform: "rotate(-90deg)", flexShrink: 0 }}>
      {rings.map(({ value, color }, index) => {
        const radius = size / 2 - thickness / 2 - index * (thickness + 1);
        const circumference = 2 * Math.PI * radius;
        return (
          <React.Fragment key={index}>
            <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--mantine-color-default-border)" strokeWidth={thickness} />
            <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke={`var(--mantine-color-${color}-filled)`} strokeWidth={thickness}
              strokeDasharray={`${circumference * Math.min(Math.max(value, 0), 100) / 100} ${circumference}`} />
          </React.Fragment>
        );
      })}
    </svg>
  );
}

export function UsageButton({ usage, quota, ...props }: { usage?: AcpSDK.UsageUpdate; quota?: Quota } & React.ComponentProps<typeof Button<"button">>) {
  const meter = busiestMeter(quota);
  const limit = quotaLimit(quota);
  const ratio = usage && usage.size > 0 ? usage.used / usage.size : 0;
  const reset = meter?.resetsAt && new Date(meter.resetsAt).getTime() > Date.now() ? formatShortTime(meter.resetsAt) : undefined;
  const rings = [
    ...(meter ? [{ value: meter.usedPercent!, color: limit ? "red" : meterColor(meter) }] : []),
    ...(usage ? [{ value: ratio * 100, color: contextColor(ratio) }] : []),
  ];

  return (
    <Button {...props} c={limit ? "red" : undefined} leftSection={<Rings rings={rings} />}>{reset}</Button>
  );
}

function UsageRow({ label, value, color, detail }: { label: string; value: number; color: string; detail?: string }) {
  return (
    <Box>
      <Group gap={6} wrap="nowrap">
        <Text size="xs" w={110} truncate style={{ flexShrink: 0 }}>{label}</Text>
        <Progress flex={1} size={6} value={Math.min(value, 100)} color={color} />
        <Text size="xs" w={34} ta="right" c={color}>{Math.round(value)}%</Text>
      </Group>
      {detail && <Text fz={10} c="dimmed" pl={116}>{detail}</Text>}
    </Box>
  );
}

function ValueRow({ label, value }: { label: string; value: string }) {
  return (
    <Group gap={6} wrap="nowrap">
      <Text size="xs" w={110} truncate style={{ flexShrink: 0 }}>{label}</Text>
      <Text size="xs" ml="auto">{value}</Text>
    </Group>
  );
}

function QuotaMeterRow({ meter }: { meter: AcpSDK.QuotaMeter }) {
  const label = meter.label ?? meter.meterId;

  if (meter.usedPercent == null) {
    const value = meter.remaining != null ? `${formatAmount(meter.remaining, meter.unit)} left`
      : meter.used != null ? formatAmount(meter.used, meter.unit) : "–";
    return <ValueRow label={label} value={value} />;
  }

  const detail = [
    meter.used != null && meter.limit != null ? `${formatAmount(meter.used, meter.unit)} / ${formatAmount(meter.limit, meter.unit)}` : undefined,
    meter.resetsAt ? `Resets ${formatTime(meter.resetsAt)}` : undefined,
  ].filter(Boolean).join(" · ");

  return <UsageRow label={label} value={meter.usedPercent} color={meterColor(meter)} detail={detail} />;
}

export function UsageDrawer({ usage, quota }: { usage?: AcpSDK.UsageUpdate; quota?: Quota }) {
  const ratio = usage && usage.size > 0 ? usage.used / usage.size : 0;

  return (
    <Paper withBorder radius="md" p={6} mah="40vh" style={{ overflowY: "auto" }}>
      <Stack gap={8}>
        {usage && (
          <Stack gap={2}>
            <Text fz={11} fw={500} c="dimmed">Session</Text>
            <UsageRow label="Context" value={ratio * 100} color={contextColor(ratio)}
              detail={`${usage.used.toLocaleString()} / ${usage.size.toLocaleString()} tokens`} />
            {usage.cost && <ValueRow label="Cost" value={formatAmount(usage.cost.amount, usage.cost.currency)} />}
          </Stack>
        )}
        {quota && (
          <Stack gap={2}>
            <Group gap={6} wrap="nowrap">
              <Text fz={11} fw={500} c="dimmed">Limits</Text>
              <Text fz={10} c="dimmed">Updated {formatTime(quota.updatedAt)}</Text>
            </Group>
            {quota.pools.length === 0 && <Text size="xs" c="dimmed">No quota data yet</Text>}
            {quota.pools.map(pool => (
              <Stack key={pool.poolId} gap={2} mt={2}>
                <Group gap={6} wrap="nowrap">
                  <Text size="xs" fw={500}>{pool.label ?? pool.poolId}</Text>
                  {(pool.state === "exhausted" || pool.state === "unavailable") && (
                    <Badge size="xs" variant="light" color={pool.state === "exhausted" ? "red" : "gray"}>{pool.state}</Badge>
                  )}
                  {pool.description && <Text fz={10} c="dimmed" truncate>{pool.description}</Text>}
                </Group>
                {pool.meters.map(meter => <QuotaMeterRow key={meter.meterId} meter={meter} />)}
              </Stack>
            ))}
          </Stack>
        )}
      </Stack>
    </Paper>
  );
}
