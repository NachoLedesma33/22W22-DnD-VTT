"""Multi-hop campaign knowledge graph powered by NetworkX.

Builds a deterministic, undirected graph from campaign docs and entities using:
- Explicit FK metadata (`actor_id`, `target_id`, `location_id`)
- Obsidian-style `[[wikilinks]]`
- Exact word-boundary entity mentions

Supports:
- Multi-hop neighbor discovery (`expand_graph_context`)
- Shortest-path reasoning between two mentioned entities (`find_entity_path`)
- Lightweight graph stats (nodes, edges, top hubs)
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

import networkx as nx

from core.agents.retrieval_fuzzy import fold_text

_WIKILINK_RE = re.compile(r"\[\[([^\[\]|]+)(?:\|[^\[\]]+)?\]\]")


@dataclass
class GraphPath:
    from_name: str
    to_name: str
    steps: list[str]
    relations: list[str]


@dataclass
class GraphExpansion:
    doc_id: str
    via_entity: str
    hops: int


class CampaignKnowledgeGraph:
    """In-memory undirected graph linking docs and campaign entities."""

    def __init__(self, docs: list[Any], entity_index: dict[str, dict[str, str]] | None = None):
        self.graph: nx.Graph = nx.Graph()
        self.entity_index = entity_index or {}
        self.docs_by_id: dict[str, Any] = {}
        self._entity_node_by_folded_name: dict[str, str] = {}
        self._build(docs)

    def _entity_node(self, entity_id: str) -> str:
        return f"ent:{entity_id}"

    def _doc_node(self, doc_id: str) -> str:
        return f"doc:{doc_id}"

    def _build(self, docs: list[Any]) -> None:
        # 1. Register entity nodes.
        for eid, info in self.entity_index.items():
            name = (info.get("name") or "").strip()
            if not name:
                continue
            node = self._entity_node(eid)
            self.graph.add_node(node, kind="entity", entity_id=eid, name=name, entity_type=info.get("type", ""))
            folded = fold_text(name)
            if len(folded) >= 2:
                self._entity_node_by_folded_name[folded] = node

        # 2. Register doc nodes and connect edges.
        for doc in docs:
            self.docs_by_id[doc.doc_id] = doc
            dnode = self._doc_node(doc.doc_id)
            self.graph.add_node(
                dnode,
                kind="doc",
                doc_id=doc.doc_id,
                name=doc.title,
                source_type=doc.source_type,
            )

            # Doc represents its own entity (if registered).
            if doc.entity_id and doc.entity_id in self.entity_index:
                enode = self._entity_node(doc.entity_id)
                self.graph.add_edge(dnode, enode, relation="ficha")

            # Explicit FK links.
            for meta_key, relation in (
                ("actor_id", "actor"),
                ("target_id", "objetivo"),
                ("location_id", "ubicado en"),
            ):
                ref_id = (doc.metadata or {}).get(meta_key, "")
                if ref_id and ref_id in self.entity_index:
                    self.graph.add_edge(dnode, self._entity_node(ref_id), relation=relation)

            haystack = f"{doc.title}\n{doc.text}"
            haystack_folded = fold_text(haystack)

            # [[wikilinks]] (including links to future/wiki concepts not yet in entity_index).
            for m in _WIKILINK_RE.finditer(haystack):
                link_raw = m.group(1).strip()
                link_folded = fold_text(link_raw)
                if not link_folded:
                    continue
                target_node = self._entity_node_by_folded_name.get(link_folded)
                if target_node is None:
                    target_node = f"wiki:{link_folded}"
                    if not self.graph.has_node(target_node):
                        self.graph.add_node(
                            target_node,
                            kind="wiki",
                            entity_id="",
                            name=link_raw,
                            entity_type="wiki",
                        )
                if dnode != target_node:
                    self.graph.add_edge(dnode, target_node, relation="enlace wiki")

            # Word-boundary mentions of known campaign entities (len >= 3).
            for eid, info in self.entity_index.items():
                if eid == doc.entity_id:
                    continue
                name = (info.get("name") or "").strip()
                if len(name) < 3:
                    continue
                folded_name = fold_text(name)
                if folded_name in haystack_folded and re.search(
                    rf"(?<!\w){re.escape(folded_name)}(?!\w)", haystack_folded
                ):
                    self.graph.add_edge(dnode, self._entity_node(eid), relation="menciona")

    def find_mentioned_entity_nodes(self, text: str) -> list[str]:
        """Return graph nodes whose entity names appear in `text` (longest first)."""
        folded = fold_text(text)
        matches: list[tuple[int, str]] = []
        for name_folded, node in self._entity_node_by_folded_name.items():
            if len(name_folded) < 3:
                continue
            if name_folded in folded and re.search(
                rf"(?<!\w){re.escape(name_folded)}(?!\w)", folded
            ):
                matches.append((len(name_folded), node))
        matches.sort(key=lambda pair: pair[0], reverse=True)
        out: list[str] = []
        for _len, node in matches:
            if node not in out:
                out.append(node)
        return out

    def expand_from_docs(
        self,
        seed_doc_ids: list[str],
        *,
        exclude_doc_ids: set[str],
        max_hops: int = 2,
        limit: int = 3,
    ) -> list[GraphExpansion]:
        """BFS over the knowledge graph (up to `max_hops` doc-to-doc hops)."""
        if not seed_doc_ids or limit <= 0:
            return []

        # Each logical doc->entity->doc step is 2 edges in the bipartite graph.
        max_edge_depth = max(2, max_hops * 2)
        visited: set[str] = set()
        queue: list[tuple[str, int, str]] = []
        for doc_id in seed_doc_ids[:3]:
            dnode = self._doc_node(doc_id)
            if self.graph.has_node(dnode):
                visited.add(dnode)
                queue.append((dnode, 0, ""))

        expansions: list[GraphExpansion] = []
        seen_docs: set[str] = set(exclude_doc_ids)

        while queue and len(expansions) < limit:
            curr, depth, via_name = queue.pop(0)
            if depth >= max_edge_depth:
                continue
            for nbr in self.graph.neighbors(curr):
                if nbr in visited:
                    continue
                visited.add(nbr)
                data = self.graph.nodes[nbr]
                kind = data.get("kind")
                next_via = via_name
                if kind in ("entity", "wiki"):
                    next_via = str(data.get("name") or via_name)
                elif kind == "doc":
                    ndoc_id = str(data.get("doc_id") or "")
                    if ndoc_id and ndoc_id not in seen_docs:
                        seen_docs.add(ndoc_id)
                        hops = max(1, (depth + 1) // 2)
                        expansions.append(
                            GraphExpansion(
                                doc_id=ndoc_id,
                                via_entity=next_via or str(data.get("name") or "vínculo"),
                                hops=hops,
                            )
                        )
                        if len(expansions) >= limit:
                            break
                queue.append((nbr, depth + 1, next_via))

        return expansions

    def find_shortest_path(self, query: str) -> GraphPath | None:
        """If `query` mentions 2+ entities, return the shortest connecting chain."""
        nodes = self.find_mentioned_entity_nodes(query)
        if len(nodes) < 2:
            return None
        src, dst = nodes[0], nodes[1]
        if src == dst:
            return None
        try:
            path = nx.shortest_path(self.graph, source=src, target=dst)
        except (nx.NetworkXNoPath, nx.NodeNotFound):
            return None

        steps: list[str] = []
        relations: list[str] = []
        for i, node in enumerate(path):
            steps.append(str(self.graph.nodes[node].get("name") or node))
            if i + 1 < len(path):
                edge_data = self.graph.get_edge_data(node, path[i + 1]) or {}
                relations.append(str(edge_data.get("relation") or "conectado"))

        return GraphPath(
            from_name=steps[0],
            to_name=steps[-1],
            steps=steps,
            relations=relations,
        )

    def stats(self) -> dict[str, Any]:
        return {
            "nodes": self.graph.number_of_nodes(),
            "edges": self.graph.number_of_edges(),
        }
