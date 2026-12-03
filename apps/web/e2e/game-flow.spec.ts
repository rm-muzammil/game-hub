import { expect, test } from "@playwright/test";

test("two players create, join, start, and make a WallRush move", async ({
  browser,
}) => {
  const hostContext = await browser.newContext();
  const guestContext = await browser.newContext();
  const hostPage = await hostContext.newPage();
  const guestPage = await guestContext.newPage();

  try {
    await hostPage.goto("/");
    await hostPage.getByLabel("Guest nickname").fill("Host");
    await hostPage.getByRole("button", { name: "Create room" }).click();
    await expect(
      hostPage.getByRole("heading", { name: "Waiting room" }),
    ).toBeVisible({ timeout: 20_000 });

    const roomCode = new URL(hostPage.url()).pathname.split("/").at(-1);
    expect(roomCode).toMatch(/^[A-HJKMNP-Z2-9]{5}$/);

    await guestPage.goto("/");
    await guestPage.getByLabel("Guest nickname").fill("Guest");
    await guestPage.getByLabel("Room code").fill(roomCode ?? "");
    await guestPage.getByRole("button", { name: "Join by code" }).click();
    await expect(
      guestPage.getByRole("heading", { name: "Waiting room" }),
    ).toBeVisible({ timeout: 20_000 });

    const startButton = hostPage.getByRole("button", { name: "Start game" });
    await expect(startButton).toBeEnabled({ timeout: 10_000 });
    await startButton.click();
    const moveButton = hostPage.getByRole("button", {
      name: "Move pawn to row 2 column 5",
    });
    await expect(moveButton).toBeVisible({ timeout: 10_000 });
    await moveButton.click();

    await expect(hostPage.getByText("Guest's turn")).toBeVisible();
    await expect(
      guestPage.getByRole("button", {
        name: "Move pawn to row 8 column 5",
      }),
    ).toBeVisible({ timeout: 10_000 });
  } finally {
    await Promise.all([hostContext.close(), guestContext.close()]);
  }
});
