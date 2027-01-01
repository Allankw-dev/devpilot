import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { StatusBox, SystemStatus } from "@/components/system-status";
import { api } from "@/lib/api";

const healthy = {
  status: "ok" as const,
  product: "DevPilot AI",
  environment: "production",
  database: "ok" as const,
  redis: "ok" as const,
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(api, "health").mockResolvedValue(healthy);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  focusManager.setFocused(undefined);
});

async function open() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SystemStatus />
    </QueryClientProvider>,
  );
  await act(() => vi.advanceTimersByTimeAsync(0));
}

it("doesn't keep a sleeping server awake: a page left open asks once", async () => {
  await open();
  expect(screen.getAllByText("Connected")).toHaveLength(3);
  await act(() => vi.advanceTimersByTimeAsync(60 * 60 * 1000));
  expect(api.health).toHaveBeenCalledTimes(1);
});

it("asks again when someone comes back to the page", async () => {
  await open();
  vi.mocked(api.health).mockResolvedValue({ ...healthy, status: "degraded", redis: "down" });
  await act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(screen.getByText("Unreachable")).toBeInTheDocument();
});

it("asks nothing while its box is closed: on a free plan every question wakes the server", async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <StatusBox />
    </QueryClientProvider>,
  );
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(api.health).not.toHaveBeenCalled();
  const box = screen.getByText("Service status").closest("details")!;
  box.open = true;
  act(() => void box.dispatchEvent(new Event("toggle")));
  await act(() => vi.advanceTimersByTimeAsync(10));
  expect(api.health).toHaveBeenCalledOnce();
  expect(screen.getByText("Database")).toBeInTheDocument();
});
