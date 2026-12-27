// Lightweight, safe Markdown renderer for Linear issue descriptions (no HTML injection, no extra deps).
import { Fragment, type ReactNode } from "react";
import styles from "./board.module.css";

function renderInline(text: string, keyPrefix: string): ReactNode[] {
	const nodes: ReactNode[] = [];
	const pattern = /(\[[^\]]+\]\(https?:\/\/[^)\s]+\)|`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|\*[^*]+\*|~~[^~]+~~)/g;
	let lastIndex = 0;
	let match: RegExpExecArray | null = pattern.exec(text);
	let i = 0;

	while (match !== null) {
		if (match.index > lastIndex) {
			nodes.push(text.slice(lastIndex, match.index));
		}
		const token = match[0];
		const key = `${keyPrefix}-${i++}`;

		if (token.startsWith("[")) {
			const linkMatch = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(token);
			if (linkMatch !== null) {
				nodes.push(
					<a key={key} href={linkMatch[2]} target="_blank" rel="noreferrer" className={styles.mdLink}>
						{linkMatch[1]}
					</a>,
				);
			} else {
				nodes.push(token);
			}
		} else if (token.startsWith("`")) {
			nodes.push(
				<code key={key} className={styles.mdInlineCode}>
					{token.slice(1, -1)}
				</code>,
			);
		} else if (token.startsWith("**") || token.startsWith("__")) {
			nodes.push(<strong key={key}>{renderInline(token.slice(2, -2), key)}</strong>);
		} else if (token.startsWith("~~")) {
			nodes.push(<del key={key}>{renderInline(token.slice(2, -2), key)}</del>);
		} else if (token.startsWith("*")) {
			nodes.push(<em key={key}>{renderInline(token.slice(1, -1), key)}</em>);
		} else {
			nodes.push(token);
		}

		lastIndex = match.index + token.length;
		match = pattern.exec(text);
	}

	if (lastIndex < text.length) {
		nodes.push(text.slice(lastIndex));
	}
	return nodes;
}

/** Renders Linear issue markdown safely as React elements. */
export function Markdown({ text }: { readonly text: string }) {
	const lines = text.replace(/\r\n/g, "\n").split("\n");
	const blocks: ReactNode[] = [];
	let i = 0;

	while (i < lines.length) {
		const line = lines[i] ?? "";

		// Fenced code block
		if (line.trimStart().startsWith("```")) {
			const codeLines: string[] = [];
			i++;
			while (i < lines.length && !(lines[i] ?? "").trimStart().startsWith("```")) {
				codeLines.push(lines[i] ?? "");
				i++;
			}
			i++; // skip closing fence
			blocks.push(
				<pre key={`code-${i}`} className={styles.mdCodeBlock}>
					<code>{codeLines.join("\n")}</code>
				</pre>,
			);
			continue;
		}

		// Empty line
		if (line.trim() === "") {
			i++;
			continue;
		}

		// Heading (# .. ####)
		const headingMatch = /^(#{1,6})\s+(.*)$/.exec(line);
		if (headingMatch !== null) {
			const content = headingMatch[2] ?? "";
			const level = headingMatch[1]?.length ?? 3;
			blocks.push(
				<div key={`h-${i}`} className={level <= 2 ? styles.mdHeadingLarge : styles.mdHeading}>
					{renderInline(content, `h-${i}`)}
				</div>,
			);
			i++;
			continue;
		}

		// Blockquote
		if (line.trimStart().startsWith(">")) {
			const quoteLines: Array<{ lineNo: number; text: string }> = [];
			while (i < lines.length && (lines[i] ?? "").trimStart().startsWith(">")) {
				quoteLines.push({ lineNo: i, text: (lines[i] ?? "").replace(/^\s*>\s?/, "") });
				i++;
			}
			blocks.push(
				<blockquote key={`q-${i}`} className={styles.mdQuote}>
					{quoteLines.map((entry, idx) => (
						<Fragment key={`q-${entry.lineNo}`}>
							{idx > 0 && <br />}
							{renderInline(entry.text, `q-${entry.lineNo}`)}
						</Fragment>
					))}
				</blockquote>,
			);
			continue;
		}

		// Unordered / task list
		if (/^\s*[-*]\s+/.test(line)) {
			const items: ReactNode[] = [];
			while (i < lines.length && /^\s*[-*]\s+/.test(lines[i] ?? "")) {
				const rawItem = (lines[i] ?? "").replace(/^\s*[-*]\s+/, "");
				const taskMatch = /^\[([ xX])\]\s+(.*)$/.exec(rawItem);
				if (taskMatch !== null) {
					const done = (taskMatch[1] ?? "").toLowerCase() === "x";
					items.push(
						<li key={`li-${i}`} className={styles.mdTaskItem}>
							<span className={styles.mdCheckbox}>{done ? "☑" : "☐"}</span>
							<span>{renderInline(taskMatch[2] ?? "", `li-${i}`)}</span>
						</li>,
					);
				} else {
					items.push(<li key={`li-${i}`}>{renderInline(rawItem, `li-${i}`)}</li>);
				}
				i++;
			}
			blocks.push(
				<ul key={`ul-${i}`} className={styles.mdList}>
					{items}
				</ul>,
			);
			continue;
		}

		// Ordered list
		if (/^\s*\d+\.\s+/.test(line)) {
			const items: ReactNode[] = [];
			while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i] ?? "")) {
				const rawItem = (lines[i] ?? "").replace(/^\s*\d+\.\s+/, "");
				items.push(<li key={`ol-${i}`}>{renderInline(rawItem, `ol-${i}`)}</li>);
				i++;
			}
			blocks.push(
				<ol key={`ol-block-${i}`} className={styles.mdList}>
					{items}
				</ol>,
			);
			continue;
		}

		// Horizontal rule
		if (/^(\s*[-*_]\s*){3,}$/.test(line)) {
			blocks.push(<hr key={`hr-${i}`} className={styles.mdHr} />);
			i++;
			continue;
		}

		// Paragraph
		const paraLines: Array<{ lineNo: number; text: string }> = [];
		while (
			i < lines.length &&
			(lines[i] ?? "").trim() !== "" &&
			!(lines[i] ?? "").trimStart().startsWith("```") &&
			!/^(#{1,6})\s+/.test(lines[i] ?? "") &&
			!(lines[i] ?? "").trimStart().startsWith(">") &&
			!/^\s*[-*]\s+/.test(lines[i] ?? "") &&
			!/^\s*\d+\.\s+/.test(lines[i] ?? "")
		) {
			paraLines.push({ lineNo: i, text: lines[i] ?? "" });
			i++;
		}
		blocks.push(
			<p key={`p-${i}`} className={styles.mdParagraph}>
				{paraLines.map((entry, idx) => (
					<Fragment key={`p-${entry.lineNo}`}>
						{idx > 0 && <br />}
						{renderInline(entry.text, `p-${entry.lineNo}`)}
					</Fragment>
				))}
			</p>,
		);
	}

	return <div className={styles.description}>{blocks}</div>;
}
