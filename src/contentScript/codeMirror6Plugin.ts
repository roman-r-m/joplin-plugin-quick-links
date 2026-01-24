
// To avoid importing @codemirror packages directly, we import CodeMirror types, then
// later, require dynamically.
//
// This allows us to continue supporting older versions of Joplin that don't depend
// on @codemirror/ packages.
import type * as CodeMirrorAutocompleteType from '@codemirror/autocomplete';
import type * as CodeMirrorStateType from '@codemirror/state';

import type { CompletionContext, CompletionResult, Completion } from '@codemirror/autocomplete';
import type { EditorView } from '@codemirror/view';
import type { Extension } from '@codemirror/state';

import { PluginContext } from './types';

const markDownLinkRegEx = /\[[^()\[\]{};>,\n]+\]\(:\/([A-Fa-f0-9]+)\)(.*)/;
const autoCompletePrefixRegEx = /[@][@][^()\[\]{};:>,\n]*|\[[^()\[\]{};>,\n]+\]\(:\/[A-Fa-f0-9]+\).*/;


export default function codeMirror6Plugin(pluginContext: PluginContext, CodeMirror: any) {
	const { autocompletion, insertCompletionText, pickedCompletion } = require('@codemirror/autocomplete') as typeof CodeMirrorAutocompleteType;
	const { EditorSelection } = require('@codemirror/state') as typeof CodeMirrorStateType;

	const completeMarkdown = async (completionContext: CompletionContext): Promise<CompletionResult> => {
		// Start completions on @@, match any characters that aren't in "()[]{};>,\n" or match a complete link to find its sessions
		const prefix = completionContext.matchBefore(autoCompletePrefixRegEx);
		if (!prefix || (prefix.from === prefix.to && !completionContext.explicit)) {
			return null;
		}

		let from = prefix.from;

		const completions: Completion[] = [];

		// Process links to notes
		if (prefix.text.substring(0,2) === '@@') {
			const searchText = prefix.text.substring(2); // Remove @@s
			const response = await pluginContext.postMessage({
				command: 'getNotes',
				prefix: searchText,
			});

			const createApplyCompletionFn = (noteTitle: string, noteId: string) => {
				return (view: EditorView, _completion: Completion, from: number, to: number) => {
					const markdownLink = `[${noteTitle}](:/${noteId})`;
					_completion.detail = markdownLink;

					view.dispatch(
					   insertCompletionText(
						   view.state,
						   markdownLink,
						   from,
						   to,
					   ),
					);

					if (response.selectText) {
						const selStart = from + 1;
						const selEnd = selStart + noteTitle.length;
						view.dispatch({
							selection: EditorSelection.range(selStart, selEnd),
						});
					}
					view.dispatch({
						annotations: [pickedCompletion.of(_completion)],
						userEvent: "input.complete",
					});
				};
			};


			const notes = response.notes;
			for (const note of notes) {
				completions.push({
					apply: createApplyCompletionFn(note.title, note.id),
					label: note.title,
					detail: response.showFolders ? `In ${note.folder ?? 'unknown'}` : undefined,
				});
			}

			const addNewNoteCompletion = (todo: boolean) => {
				const title = searchText;
				const description = todo ? 'New Task' : 'New Note';
				completions.push({
					label: description,
					detail: `"${title}"`,
					apply: async (view, completion, from, to) => {
						const response = await pluginContext.postMessage({
							command: 'createNote',
							title,
							todo,
						});

						const applyCompletion = createApplyCompletionFn(title, response.newNote.id);
						applyCompletion(view, completion, from, to);
					},
				});
			};

			if (response.allowNewNotes && searchText.length > 0) {
				addNewNoteCompletion(true);
				addNewNoteCompletion(false);
			}

		}
		// Process anchors to headers
		else {
			const match = prefix.text.match(markDownLinkRegEx); // get noteId and filter
			const response = await pluginContext.postMessage({
				command: 'getHeaders',
				noteId: match[1],
				filter: match[2],

			});

			from = prefix.to - 1 - match[2].length;

			const createApplyCompletionFn = (slug: string) => {
				return (view: EditorView, _completion: Completion, from: number, to: number) => {
					const anchor = `#${slug})`;

					view.dispatch(
					   insertCompletionText(
						   view.state,
						   anchor,
						   from,
						   to,
					   ),
					);
				};
			};
			const headers = response.headers;
			for (const header of headers) {
				completions.push({
					apply: createApplyCompletionFn(header.slug),
					label: header.text,
				});
			}
		}

		return {
			from: from,
			options: completions,
			filter: false,
		};
	};

	let extension: Extension;

	if (CodeMirror.joplinExtensions) {
		extension = CodeMirror.joplinExtensions.completionSource(completeMarkdown);
	} else {
		// The override field doesn't work if there are multiple
		// plugins that try to use autocomplete. As such, only use it
		// if the Joplin autocomplete extension isn't available.
		extension = autocompletion({
			override: [ completeMarkdown ],
		});
	}

	CodeMirror.addExtension([
		extension,
		autocompletion({
			tooltipClass: () => 'quick-links-completions',
			activateOnCompletion: (completion: Completion) => {
				if (completion.hasOwnProperty('detail')) {
					if (completion.detail.match(markDownLinkRegEx)) {
						return true;
					}
				}
			  return false;
			},
		}),
	]);
}

