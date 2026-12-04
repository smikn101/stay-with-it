import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Brain Dump | Stay With It",
  description: "Clear your head, choose what matters, and let the rest wait.",
};

export default function BrainDumpLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
