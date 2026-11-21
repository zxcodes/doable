import {
  ComputerIcon,
  Logout03Icon,
  Moon02Icon,
  PaintBoardIcon,
  Sun03Icon,
  UnfoldMoreIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";

import { colorThemes as colorThemeOptions } from "@/components/theme-config";
import { useTheme } from "@/components/theme-context";
import { ThemeSwatch } from "@/components/theme-provider";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

const getInitials = (name: string) =>
  name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

const themeOptions = [
  { value: "light", label: "Light", icon: Sun03Icon },
  { value: "dark", label: "Dark", icon: Moon02Icon },
  { value: "system", label: "System", icon: ComputerIcon },
] as const;

export function NavUser({ user }: { user: { name: string; image: string | null } }) {
  const { preference, setPreference, colorTheme, setColorTheme } = useTheme();
  const displayName = user.name;
  const avatarFallbackDelay = user.image ? 600 : undefined;
  const signOut = useMutation({
    mutationFn: async () => {
      const response = await fetch("/api/auth/sign-out", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (!response.ok) throw new Error("Signing out failed. Try again.");
    },
    onSuccess: () => window.location.replace("/sign-in"),
    onError: (error) => toast.error(error.message),
  });

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="lg"
          className="w-full"
          aria-label={`Account menu for ${displayName}`}
        >
          <Avatar size="sm">
            <AvatarImage src={user.image ?? undefined} alt="" />
            <AvatarFallback delayMs={avatarFallbackDelay}>
              {getInitials(displayName)}
            </AvatarFallback>
          </Avatar>
          <span className="min-w-0 flex-1 truncate text-left text-ui font-medium text-foreground">
            {displayName}
          </span>
          <HugeiconsIcon icon={UnfoldMoreIcon} strokeWidth={1.75} data-icon="inline-end" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        className="w-(--radix-dropdown-menu-trigger-width) min-w-56"
        side="top"
        align="end"
        sideOffset={4}
      >
        <DropdownMenuLabel>
          <Avatar size="sm">
            <AvatarImage src={user.image ?? undefined} alt="" />
            <AvatarFallback delayMs={avatarFallbackDelay}>
              {getInitials(displayName)}
            </AvatarFallback>
          </Avatar>
          <span className="truncate text-ui font-medium text-foreground">{displayName}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <div className="flex items-center justify-between gap-2">
          <DropdownMenuLabel>
            <HugeiconsIcon icon={Sun03Icon} strokeWidth={1.75} />
            Mode
          </DropdownMenuLabel>
          <ToggleGroup
            type="single"
            variant="segmented"
            size="theme"
            value={preference}
            aria-label="Mode"
            onValueChange={(value) => {
              const option = themeOptions.find((item) => item.value === value);
              if (option) setPreference(option.value);
            }}
          >
            {themeOptions.map((option) => (
              <ToggleGroupItem
                key={option.value}
                value={option.value}
                aria-label={`${option.label} mode`}
              >
                <HugeiconsIcon icon={option.icon} strokeWidth={1.75} />
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <DropdownMenuLabel>
            <HugeiconsIcon icon={PaintBoardIcon} strokeWidth={1.75} />
            Theme
          </DropdownMenuLabel>
          <ToggleGroup
            type="single"
            variant="segmented"
            size="theme"
            className="max-md:grid max-md:w-full max-md:grid-cols-6"
            value={colorTheme}
            aria-label="Theme"
            onValueChange={(value) => {
              const option = colorThemeOptions.find((item) => item.value === value);
              if (option) setColorTheme(option.value);
            }}
          >
            {colorThemeOptions.map((option) => (
              <ToggleGroupItem
                key={option.value}
                value={option.value}
                aria-label={`${option.label} theme`}
                title={option.label}
                className="max-md:min-w-0"
              >
                <ThemeSwatch colorTheme={option.value} />
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem onSelect={() => signOut.mutate()} disabled={signOut.isPending}>
            {signOut.isPending ? (
              <Spinner />
            ) : (
              <HugeiconsIcon icon={Logout03Icon} strokeWidth={1.75} />
            )}
            Sign out
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
