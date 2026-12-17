import { cn } from "@workspace-app/ui";
import { Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import { useId } from "react";
import { modKeyLabel } from "../../app/shell/useGlobalShortcut";
import { useTheme } from "../../app/theme/ThemeProvider";
import type { ThemePreference } from "../../app/theme/theme";

const themeOptions: Array<{
  value: ThemePreference;
  label: string;
  hint: string;
  icon: LucideIcon;
}> = [
  { value: "system", label: "System", hint: "Follow your device setting", icon: Monitor },
  { value: "light", label: "Light", hint: "Always use the light theme", icon: Sun },
  { value: "dark", label: "Dark", hint: "Always use the dark theme", icon: Moon },
];

export function ThemeSelector() {
  const { preference, resolved, setPreference } = useTheme();
  const name = useId();
  return (
    <fieldset>
      <legend className="sr-only">Theme</legend>
      <div className="grid gap-2 sm:grid-cols-3">
        {themeOptions.map((option) => {
          const Icon = option.icon;
          const checked = preference === option.value;
          return (
            <label
              key={option.value}
              className={cn(
                "flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors duration-150",
                "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent",
                checked
                  ? "border-accent bg-accent-subtle"
                  : "border-border bg-surface hover:bg-hover",
              )}
            >
              <input
                type="radio"
                name={name}
                value={option.value}
                checked={checked}
                onChange={() => setPreference(option.value)}
                className="sr-only"
              />
              <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted" strokeWidth={1.75} />
              <span>
                <span className="block text-[13px] font-medium">{option.label}</span>
                <span className="block text-[12px] text-muted">{option.hint}</span>
              </span>
            </label>
          );
        })}
      </div>
      <p className="mt-2 text-[12px] text-muted" aria-live="polite">
        Currently showing the {resolved} theme. Saved on this device.
      </p>
    </fieldset>
  );
}

export const shortcuts = [
  { keys: [modKeyLabel, "K"], action: "Open the command palette" },
  { keys: ["Esc"], action: "Close dialogs and menus" },
];
