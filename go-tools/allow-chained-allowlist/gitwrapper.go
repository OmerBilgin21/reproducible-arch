package main

import (
	"path/filepath"
	"strings"
)

const gitWrapper = "~/.claude/scripts/git-in.sh"

var gitWrapperSubcommands = map[string]bool{
	"log":       true,
	"show":      true,
	"diff":      true,
	"status":    true,
	"blame":     true,
	"ls-files":  true,
	"ls-tree":   true,
	"describe":  true,
	"shortlog":  true,
	"cat-file":  true,
	"grep":      true,
	"rev-parse": true,
}

func IsGitWrapperCall(segment string, cwd string, home string) bool {
	tokens := strings.Fields(NormalizeSegment(segment))
	if len(tokens) == 0 || ResolvePath(tokens[0], cwd, home) != ResolvePath(gitWrapper, cwd, home) {
		return false
	}

	targets, err := FindRedirectTargets(segment)

	return err == nil && len(targets) == 0
}

func CdTarget(command string) (string, bool) {
	if command != "cd" && !strings.HasPrefix(command, "cd ") {
		return "", false
	}

	target := strings.TrimSpace(strings.TrimPrefix(command, "cd"))

	if len(target) >= 2 && (target[0] == '\'' || target[0] == '"') && target[len(target)-1] == target[0] {
		target = target[1 : len(target)-1]
	}

	return target, true
}

func ResolveDirectory(target string, directory string, home string) string {
	if target == "-" || strings.ContainsAny(target, "$`*?") {
		return ""
	}

	if target == "" {
		return home
	}

	resolved := ResolvePath(target, directory, home)
	if !filepath.IsAbs(resolved) {
		return ""
	}

	return resolved
}

func GitWrapperCall(command string, directory string) string {
	tokens := strings.Fields(command)
	if len(tokens) < 2 || tokens[0] != "git" || !gitWrapperSubcommands[tokens[1]] {
		return ""
	}

	target := "<dir>"
	if directory != "" {
		target = shellQuote(directory)
	}

	return gitWrapper + " " + target + " " + strings.TrimPrefix(command, "git ")
}

func GitWrapperReason(calls []string) string {
	return "cd followed by git is blocked: in plan mode Claude Code prompts for it no matter what is allowed. " +
		"Run the git part through the read-only wrapper instead, each call as its own Bash call, not chained with anything:\n" +
		strings.Join(calls, "\n") +
		"\nRun the rest of the original command as separate calls."
}

func shellQuote(value string) string {
	if !strings.ContainsAny(value, " \t'\"$`\\*?;&|<>()") {
		return value
	}

	return "'" + strings.ReplaceAll(value, "'", `'\''`) + "'"
}
