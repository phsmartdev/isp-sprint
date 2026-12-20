#!/usr/bin/env python3
"""Aggregate the minimal isolated Bio access log into Marketing Studio metric JSON."""
import argparse, collections, datetime, json, re
p=argparse.ArgumentParser()
p.add_argument("log")
p.add_argument("--source",default="https://bio.bktele.com.br/")
a=p.parse_args()
counts=collections.Counter()
with open(a.log,encoding="utf-8") as f:
    for line in f:
        fields=line.strip().split()
        if len(fields)!=3: continue
        timestamp,path,status=fields
        if status!="200": continue
        try: day=datetime.datetime.fromisoformat(timestamp).date().isoformat()
        except ValueError: continue
        if path in ("/","/index.html"):
            counts[(day,"Bio BKT","visualizacoes")]+=1
        elif re.fullmatch(r"/go/[a-f0-9]{16}\.html",path):
            counts[(day,"Bio "+path[4:-5],"cliques")]+=1
rows=[{"channel":"institucional","profile":profile,"scope":"proprio","startOn":day,"endOn":day,"metric":metric,"value":n,"source":a.source} for (day,profile,metric),n in sorted(counts.items())]
print(json.dumps({"metrics": rows},ensure_ascii=False))
