// Imported only by the UI preview branch. State lives in this page's JS heap.
type Task = {
  id: string;
  assignee_id: string;
  title: string;
  status: string;
  version: number;
  attempt: number;
  result: string | null;
};
type Message = {
  id: string;
  sender_id: string;
  recipient_id: string;
  body: string;
};

export function createDemo() {
  const projects = [
    { id: "release", display_name: "リリース準備", classification: "public" },
    { id: "design", display_name: "デザイン検証", classification: "public" },
  ];
  const tasks: Record<string, Task[]> = {
    release: [
      {
        id: "draft",
        assignee_id: "writer",
        title: "更新のお知らせを下書きする",
        status: "review",
        version: 3,
        attempt: 1,
        result:
          "新しいダッシュボードでタスクの進捗とメッセージをまとめて確認できます。",
      },
      {
        id: "check",
        assignee_id: "tester",
        title: "モバイル表示を確認する",
        status: "queued",
        version: 1,
        attempt: 0,
        result: null,
      },
    ],
    design: [
      {
        id: "icons",
        assignee_id: "designer",
        title: "アイコンの配色を調整する",
        status: "running",
        version: 2,
        attempt: 1,
        result: null,
      },
    ],
  };
  const messages: Record<string, Message[]> = {
    release: [
      {
        id: "note",
        sender_id: "writer",
        recipient_id: "owner",
        body: "下書きを用意しました。レビューをお願いします。",
      },
    ],
    design: [],
  };
  const config = { revision: "demo", paused: 0 };
  let serial = 0;
  return (input: Record<string, unknown>): unknown => {
    switch (input.type) {
      case "whoami":
        return { id: "owner" };
      case "projects.list":
        return projects;
      case "config.pause":
        config.paused = input.paused ? 1 : 0;
        return { ...config };
      case "config.get":
        return { ...config };
    }
    const project = String(input.projectId);
    if (!Object.hasOwn(tasks, project))
      throw Error("プロジェクトを選んでください");
    const list = tasks[project];
    if (input.type === "inbox.list") return [...list];
    if (input.type === "messages.list") return [...messages[project]];
    if (config.paused && input.type !== "task.cancel")
      throw Error("デモを再開してください");
    const id = "demo-" + ++serial;
    switch (input.type) {
      case "task.create":
        list.unshift({
          id,
          title: String(input.title),
          assignee_id: String(input.assigneeId),
          status: "queued",
          version: 1,
          attempt: 0,
          result: null,
        });
        return { id };
      case "message.send":
        messages[project].unshift({
          id,
          sender_id: "owner",
          recipient_id: String(input.to),
          body: String(input.body),
        });
        return { id };
      case "task.cancel":
      case "review.submit": {
        const task = list.find((t) => t.id === input.taskId);
        if (!task || task.version !== input.expectedVersion)
          throw Error("更新して再試行してください");
        task.status =
          input.type === "task.cancel"
            ? "cancelled"
            : input.verdict === "approve"
              ? "succeeded"
              : "queued";
        task.version++;
        return { id: task.id };
      }
      default:
        throw Error("プレビュー対象外です");
    }
  };
}
