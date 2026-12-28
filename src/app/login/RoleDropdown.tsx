"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { getRoleDisplayLabel } from "@/lib/auth/permissions";
import { STAFF_ROLES, type StaffRole } from "@/types/database";

interface RoleDropdownProps {
  value: StaffRole | "";
  onChange: (role: StaffRole) => void;
}

export function RoleDropdown({ value, onChange }: RoleDropdownProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const roles = STAFF_ROLES.filter((role) =>
    getRoleDisplayLabel(role).toLowerCase().includes(query.trim().toLowerCase())
  );
  const activeRole = roles[activeIndex];

  useEffect(() => {
    if (open) search.current?.focus();
  }, [open]);

  useEffect(() => {
    if (open && activeRole) {
      document.getElementById(`login-role-${activeRole}`)?.scrollIntoView({ block: "nearest" });
    }
  }, [open, activeRole]);

  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };

  const selectRole = (role: StaffRole) => {
    onChange(role);
    close();
  };

  return (
    <div
      className="relative"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <label id="login-role-label" htmlFor="login-role" className="mb-2 block text-sm font-medium">
        Role
      </label>
      <button
        id="login-role"
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? "login-role-options" : undefined}
        aria-labelledby="login-role-label login-role-value"
        onClick={() => {
          setQuery("");
          setActiveIndex(value ? STAFF_ROLES.indexOf(value) : 0);
          setOpen(!open);
        }}
        className="flex h-12 w-full items-center justify-between rounded-lg border border-field-border bg-surface px-3.5 text-left text-base outline-none transition-colors focus-visible:border-brand focus-visible:ring-2 focus-visible:ring-brand-border aria-expanded:border-brand"
      >
        <span id="login-role-value" className={value ? undefined : "text-ink-muted"}>{value ? getRoleDisplayLabel(value) : "Select a role"}</span>
        <ChevronDown aria-hidden="true" className={`size-4 text-ink-muted transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div className="absolute inset-x-0 top-full z-10 mt-1.5 overflow-hidden rounded-lg border border-field-border bg-surface shadow-lg">
          <div className="flex items-center gap-2 border-b border-divider px-3.5">
            <Search aria-hidden="true" className="size-4 shrink-0 text-ink-muted" />
            <input
              ref={search}
              type="text"
              role="combobox"
              aria-label="Search roles"
              aria-autocomplete="list"
              aria-expanded="true"
              aria-controls="login-role-options"
              aria-activedescendant={activeRole ? `login-role-${activeRole}` : undefined}
              autoComplete="off"
              placeholder="Search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActiveIndex(0);
              }}
              onKeyDown={(event) => {
                switch (event.key) {
                  case "ArrowDown":
                  case "ArrowUp": {
                    event.preventDefault();
                    const step = event.key === "ArrowDown" ? 1 : -1;
                    setActiveIndex(Math.max(0, Math.min(roles.length - 1, activeIndex + step)));
                    break;
                  }
                  case "Enter":
                    event.preventDefault();
                    if (activeRole) selectRole(activeRole);
                    break;
                  case "Escape":
                    event.preventDefault();
                    close();
                    break;
                }
              }}
              className="h-11 w-full text-base outline-none placeholder:text-ink-muted"
            />
          </div>
          <ul id="login-role-options" role="listbox" aria-labelledby="login-role-label" className="max-h-52 overflow-y-auto p-1">
            {roles.map((role, index) => (
              <li
                key={role}
                id={`login-role-${role}`}
                role="option"
                aria-selected={value === role}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => selectRole(role)}
                className={`flex min-h-10 cursor-pointer items-center justify-between rounded-md px-2.5 py-2 text-sm hover:bg-subtle ${index === activeIndex ? "bg-subtle" : ""}`}
              >
                {getRoleDisplayLabel(role)}
                {value === role && <Check aria-hidden="true" className="size-4 text-brand" />}
              </li>
            ))}
          </ul>
          {roles.length === 0 && (
            <p role="status" className="px-3.5 pb-3 text-sm text-ink-secondary">No roles found.</p>
          )}
        </div>
      )}
    </div>
  );
}
