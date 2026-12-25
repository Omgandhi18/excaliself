import { expect, test } from "vitest"
import { gitlabRef, parseGitLabHost } from "./link"

test("issue and merge request links name their project and number", () => {
  expect(
    gitlabRef("https://gitlab.com/group/sub.team/app/-/issues/12"),
  ).toEqual({
    origin: "https://gitlab.com",
    project: "group/sub.team/app",
    kind: "issue",
    iid: "12",
  })
  expect(
    gitlabRef("https://git.example.com:8443/a/b/-/merge_requests/7/diffs?x#n"),
  ).toMatchObject({
    origin: "https://git.example.com:8443",
    kind: "merge_request",
    iid: "7",
  })
  expect(gitlabRef("https://gitlab.com/a/b/-/work_items/3")?.kind).toBe("issue")
})

test("nothing else is one", () => {
  for (const link of [
    "",
    "gitlab.com/a/b/-/issues/1",
    "https://gitlab.com/a/b",
    "https://gitlab.com/a/b/issues/1",
    "https://gitlab.com/a/-/issues/1",
    "https://gitlab.com/a/b/-/issues/new",
    "https://gitlab.com/a/b/-/issues/99999999999",
    "https://gitlab.com/a/%2e%2e%2f/b/-/issues/1",
    "https://user:pass@gitlab.com/a/b/-/issues/1",
    "ftp://gitlab.com/a/b/-/issues/1",
    "javascript:alert(1)//a/b/-/issues/1",
  ])
    expect(gitlabRef(link), link).toBeNull()
})

test("a host comes with its token, or without one", () => {
  expect(parseGitLabHost("gitlab.com=glpat-a=b")).toEqual({
    origin: "https://gitlab.com",
    token: "glpat-a=b",
  })
  expect(parseGitLabHost(" git.lan:8443 ")).toEqual({
    origin: "https://git.lan:8443",
  })
  expect(parseGitLabHost("http://git.lan=t")?.origin).toBe("http://git.lan")
  for (const entry of ["=glpat", "gitlab.com/group=t", "a b=t", "user@host=t"])
    expect(parseGitLabHost(entry), entry).toBeNull()
})
