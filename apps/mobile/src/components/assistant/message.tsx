import { memo } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import type { ChatMessage, Proposal } from "@/api/ai";
import { MarkdownLite } from "@/components/markdown-lite";
import { Text } from "@/components/text";
import { radius, space } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";
import { ProposalCard } from "./proposal-card";

type Props = {
  m: ChatMessage;
  notices?: string[];
  streaming?: boolean;
  onLink: (target: string) => void;
  onUrl: (url: string) => void;
  onApply: (p: Proposal) => Promise<void>;
  onDiscard: (p: Proposal) => Promise<void>;
  onOpen?: (p: Proposal) => void;
};

/**
 * One turn of the conversation: the user's message as a bubble on the right; the assistant's
 * reply as text, with the tools it used (searching, reading notes), notices, an error if the turn
 * failed, and the changes it proposed as cards to apply or discard.
 */
export const MessageItem = memo(function MessageItem({ m, notices = [], streaming, onLink, onUrl, onApply, onDiscard, onOpen }: Props) {
  const { colors } = useTheme();
  if (m.role === "user")
    return (
      <View style={[styles.user, { backgroundColor: colors.accentWash }]} accessibilityLabel={`You: ${m.content}`}>
        <Text selectable>{m.content}</Text>
      </View>
    );
  return (
    <View style={styles.reply} accessibilityLiveRegion={streaming ? "polite" : "none"}>
      {m.tools.length ? (
        <View style={styles.tools}>
          {m.tools.map((t, i) => (
            <View key={i} style={[styles.tool, { borderColor: colors.hairline }]}>
              <Text variant="meta" tone="slate" numberOfLines={1}>
                {t.label}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {m.content ? <MarkdownLite text={m.content} maxLines={2000} onLink={onLink} onUrl={onUrl} /> : null}
      {streaming && !m.content ? (
        <View style={styles.thinking} accessibilityLabel="The assistant is replying">
          <ActivityIndicator size="small" color={colors.slate} />
          <Text variant="meta" tone="fog">
            Thinking…
          </Text>
        </View>
      ) : null}
      {notices.map((n, i) => (
        <Text key={i} variant="meta" tone="fog">
          {n}
        </Text>
      ))}
      {m.error ? (
        <Text variant="label" tone="negative" accessibilityRole="alert">
          {m.error}
        </Text>
      ) : null}
      {m.proposals.map((p) => (
        <ProposalCard key={p.id} proposal={p} onApply={() => onApply(p)} onDiscard={() => onDiscard(p)} onOpen={onOpen && p.noteId ? () => onOpen(p) : undefined} />
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  user: { alignSelf: "flex-end", maxWidth: "88%", paddingHorizontal: space[3], paddingVertical: space[2], borderRadius: radius.panel + 4 },
  reply: { gap: space[2] },
  tools: { flexDirection: "row", flexWrap: "wrap", gap: space[1] },
  tool: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.tag + 2, paddingHorizontal: space[2], paddingVertical: 2, maxWidth: "100%" },
  thinking: { flexDirection: "row", alignItems: "center", gap: space[2] },
});
