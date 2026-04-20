SHELL := /bin/bash

# Load .env if present (non-fatal if absent)
ifneq (,$(wildcard .env))
	include .env
	export
endif

DATABASE_URL ?= postgres://toby:postgres@localhost:5432/win369?sslmode=disable

.PHONY: run build test lint migrate-up migrate-down sqlc tidy

run:
	go run ./cmd/api

build:
	go build -o bin/api ./cmd/api

test:
	go test ./...

lint:
	go vet ./... && gofmt -s -l .

migrate-up:
	goose -dir migrations postgres "$(DATABASE_URL)" up

migrate-down:
	goose -dir migrations postgres "$(DATABASE_URL)" down

sqlc:
	sqlc generate

tidy:
	go mod tidy
