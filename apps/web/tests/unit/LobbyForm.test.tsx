import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { getLobbyValidationError, LobbyForm } from "../../components/LobbyForm";

describe("LobbyForm", () => {
  it("validates guest nicknames and room codes", () => {
    expect(getLobbyValidationError("   ", "")).toMatch(/Nickname/);
    expect(getLobbyValidationError("Player", "O0I1!")).toMatch(/room code/i);
    expect(getLobbyValidationError("Player", "2ABCD")).toBeNull();
  });

  it("creates a room with validated form choices", async () => {
    const onCreate = vi.fn().mockResolvedValue(undefined);
    render(
      <LobbyForm
        onCreate={onCreate}
        onQuickPlay={vi.fn().mockResolvedValue(undefined)}
        onJoinCode={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Guest nickname"), {
      target: { value: "  Guest One  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "4 players" }));
    fireEvent.click(screen.getByRole("button", { name: "Private" }));
    fireEvent.click(screen.getByRole("button", { name: "Create room" }));

    await waitFor(() => {
      expect(onCreate).toHaveBeenCalledWith({
        nickname: "Guest One",
        gameId: "wall-rush",
        maxPlayers: 4,
        isPublic: false,
      });
    });
  });

  it("starts Quick Play with the selected game and player count", async () => {
    const onQuickPlay = vi.fn().mockResolvedValue(undefined);
    render(
      <LobbyForm
        onCreate={vi.fn().mockResolvedValue(undefined)}
        onQuickPlay={onQuickPlay}
        onJoinCode={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Guest nickname"), {
      target: { value: "Quick Guest" },
    });
    fireEvent.click(screen.getByRole("button", { name: "4 players" }));
    fireEvent.click(screen.getByRole("button", { name: "Quick Play" }));

    await waitFor(() => {
      expect(onQuickPlay).toHaveBeenCalledWith({
        nickname: "Quick Guest",
        gameId: "wall-rush",
        maxPlayers: 4,
      });
    });
  });

  it("requires a valid five-character code before joining", () => {
    render(
      <LobbyForm
        onCreate={vi.fn().mockResolvedValue(undefined)}
        onQuickPlay={vi.fn().mockResolvedValue(undefined)}
        onJoinCode={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Guest nickname"), {
      target: { value: "Guest" },
    });
    fireEvent.change(screen.getByLabelText("Room code"), {
      target: { value: "abc0" },
    });

    expect(screen.getByRole("button", { name: "Join by code" })).toBeDisabled();
    expect(
      screen.getByText(/valid 5-character room code/i),
    ).toBeInTheDocument();
  });
});
