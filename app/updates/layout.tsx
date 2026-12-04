import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Update Log | Stay With It",
  description: "See how Stay With It has grown into a gentler focus and planning tool.",
};

export default function UpdatesLayout({ children }: Readonly<{ children: React.ReactNode }>) { return children; }
